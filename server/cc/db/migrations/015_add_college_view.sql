-- Adds College View to the nearby apartment buildings.
insert into directory_entries (id, kind, position, details)
values ('apt-college-view', 'apartment', 7, '{"title":"College View","kicker":"5420 55th St · 92115","meta":"1, 2, 3 & 4 bedroom floor plans","price":"About $1,600–$2,965/mo","summary":"Fully furnished apartments with private bedrooms and bathrooms, across the street from SDSU. Prices differ between listing sites, so confirm the current rate when you tour.","accent":"sky","emoji":"🏢","facts":[["Where","5420 55th St, 92115"],["Homes","Fully furnished · Private bed & bath"],["Extras","Pool · Fitness room · Lounge"]]}')
on conflict (id) do nothing;
