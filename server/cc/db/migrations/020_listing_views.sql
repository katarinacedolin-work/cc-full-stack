-- How often each listing was opened, per campus day and per where the visitor came from. Only
-- counts are kept, never who looked.
create table listing_views (
  listing_id text not null,
  seller_id text not null,
  day date not null,
  source text not null check (source in ('home', 'browse', 'store', 'link')),
  views integer not null default 0,
  primary key (listing_id, day, source)
);

create index listing_views_seller_idx on listing_views (seller_id, day);
