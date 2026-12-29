-- Photos a student uploaded, so a housing post can use only a picture this app stored.
create table uploaded_images (
  image_id text primary key,
  user_id text not null,
  url text not null,
  created_at timestamptz not null default now()
);

create index uploaded_images_user_idx on uploaded_images (user_id);
