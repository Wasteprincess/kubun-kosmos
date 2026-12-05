-- Kubun-Kosmos, Phase 1: zentrales Datenmodell (PostgreSQL 15+)
-- Ein System für Inhalts-Kubuns und Meta-Kubuns. Links sind typisiert und gewichtet.
-- Interaktionsdaten: nur anhängen, pseudonym, nur mit Einwilligung, löschbar (DSGVO Art. 17).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- Kubuns und Schema
create table kubun (
  id          text primary key,                 -- z. B. 'filme', 'meta:genre'
  label       text not null,
  item_label  text not null default 'Eintrag',
  grp         text,
  is_meta     boolean not null default false,
  config      jsonb not null default '{}',      -- sections, regions, poles, subtitle, search, note
  created_at  timestamptz not null default now()
);

create table property (
  kubun_id     text not null references kubun(id) on delete cascade,
  key          text not null,
  label        text not null,
  type         text not null check (type in ('int','float','range','enum','bool','string','text','links','kubunlink')),
  weight       real not null default 1 check (weight between 0 and 3),
  meta_kubun   text references kubun(id),       -- Werte sind Objekte dieses Meta-Kubuns
  target_kubun text references kubun(id),       -- bei kubunlink
  config       jsonb not null default '{}',     -- min, max, unit, order, empty, missing, label_true …
  position     int not null default 0,
  primary key (kubun_id, key)
);

-- ---------------------------------------------------------------- Objekte und Werte
create table object (
  id         bigserial primary key,
  kubun_id   text not null references kubun(id) on delete cascade,
  ext_id     text not null,                     -- ID aus der Quelle (Sheet-Zeile, CSV-ID, Meta-ID)
  title      text not null,
  props      jsonb not null default '{}',       -- skalare Werte und Listen ohne Meta-Bezug
  parent_id  bigint references object(id),      -- Hierarchie in Meta-Kubuns
  source     jsonb not null default '{}',       -- Herkunft (Drive-ID, Tab, Zeile, Importlauf)
  updated_at timestamptz not null default now(),
  unique (kubun_id, ext_id)
);
create index object_kubun on object(kubun_id);
create index object_props on object using gin (props);

-- Typisierte, gewichtete Links: Wert -> Meta-Objekt oder Objekt -> Objekt eines anderen Kubuns
create table link (
  source_id   bigint not null references object(id) on delete cascade,
  prop_key    text not null,
  target_id   bigint not null references object(id) on delete cascade,
  weight      real not null default 1,          -- z. B. Flächenanteil einer Farbe, Hauptland
  provenance  text not null default 'quelle',   -- quelle | abgeleitet | muster | manuell
  confidence  real not null default 1 check (confidence between 0 and 1),
  position    int not null default 0,
  primary key (source_id, prop_key, target_id)
);
create index link_target on link(target_id);

-- Vorberechnete Ähnlichkeit zwischen Meta-Objekten (begrenzte Tiefe, keine Rekursion zur Laufzeit)
create table meta_similarity (
  a   bigint not null references object(id) on delete cascade,
  b   bigint not null references object(id) on delete cascade,
  sim real not null check (sim between 0 and 1),
  primary key (a, b)
);

-- Vorberechnete Nachbarn je Objekt (Phase 1: 50 bis 100 je Objekt, Teil-Distanzen für die Transparenz)
create table neighbour (
  object_id    bigint not null references object(id) on delete cascade,
  neighbour_id bigint not null references object(id) on delete cascade,
  distance     real not null,
  parts        jsonb not null default '{}',
  algo         text not null default 'soft+idf',
  primary key (object_id, neighbour_id, algo)
);

-- Rückverweise je Meta-Objekt und Kubun (Grundlage für Zähler, Seltenheit, Navigation)
create view meta_backrefs as
select t.id as meta_object_id, t.kubun_id as meta_kubun, t.title as meta_title,
       s.kubun_id as kubun, count(*) as refs, array_agg(s.id order by s.title) as objects
from link l
join object t on t.id = l.target_id
join kubun mk on mk.id = t.kubun_id and mk.is_meta
join object s on s.id = l.source_id
group by t.id, t.kubun_id, t.title, s.kubun_id;

-- ---------------------------------------------------------------- Prüfliste (Zuordnung Text -> Meta-Objekt)
create table review_item (
  id          bigserial primary key,
  meta_kubun  text not null references kubun(id) on delete cascade,
  raw_value   text not null,
  kubun_id    text,
  object_title text,
  property    text,
  status      text not null default 'offen' check (status in ('offen','alias','neu','verworfen')),
  resolved_to bigint references object(id),
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- Teilnehmende und Einwilligung
create table participant (
  id               uuid primary key default gen_random_uuid(),   -- pseudonym, keine E-Mail, kein Name
  consent_version  text not null,                                 -- Version des Einwilligungstexts
  consented_at     timestamptz not null default now(),
  withdrawn_at     timestamptz,
  study            text,                                          -- z. B. 'pilot-2027-01'
  optional         jsonb not null default '{}'                    -- freiwillige Angaben nur mit eigener Einwilligung
);

-- Ereignisse: nur anhängen (Schema kubun.interactions/v1 aus dem Demonstrator)
create table event (
  id             bigserial primary key,
  participant_id uuid not null references participant(id) on delete cascade,   -- Löschung entfernt alle Ereignisse
  session_id     text not null,
  kubun_id       text,
  type           text not null,
  at             timestamptz not null,
  received_at    timestamptz not null default now(),
  payload        jsonb not null default '{}'
);
create index event_participant on event(participant_id, at);
create index event_type on event(type);

create or replace function event_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'event ist nur anhängbar (kein UPDATE)';
end $$;
create trigger event_no_update before update on event for each row execute function event_append_only();

-- Auswertung: welche Facetten Menschen gewichten oder mögen (Grundlage für gelernte Standardgewichte)
create view facet_interest as
select kubun_id, payload->>'key' as prop_key, type, count(*) as n, count(distinct participant_id) as participants
from event
where type in ('weight_add','filter_add','facet_like','facet_unlike')
group by kubun_id, payload->>'key', type;
