-- Run once in the Supabase SQL editor on a new project
create table profiles(id uuid primary key references auth.users on delete cascade, handle text unique not null check(handle ~ '^[a-z0-9_]{3,15}$'), name text not null check(char_length(name) between 1 and 50), bio text not null default '' check(char_length(bio)<=160), verified boolean not null default false, suspended boolean not null default false);
create table billing(user_id uuid primary key references profiles on delete cascade, customer_id text unique not null);
create table posts(id bigint generated always as identity primary key, author uuid not null default auth.uid() references profiles on delete cascade, parent_id bigint references posts on delete cascade, body text not null check(char_length(trim(body)) between 1 and 4000), hidden boolean not null default false, created_at timestamptz not null default now());
create table likes(user_id uuid default auth.uid() references profiles on delete cascade, post_id bigint references posts on delete cascade, primary key(user_id,post_id));
create table follows(follower uuid default auth.uid() references profiles on delete cascade, followee uuid references profiles on delete cascade, primary key(follower,followee), check(follower<>followee));
create table blocks(blocker uuid default auth.uid() references profiles on delete cascade, blocked uuid references profiles on delete cascade, primary key(blocker,blocked));
create table reports(reporter uuid default auth.uid() references profiles on delete cascade, post_id bigint references posts on delete cascade, created_at timestamptz default now(), primary key(reporter,post_id));
create table messages(id bigint generated always as identity primary key, sender uuid not null default auth.uid() references profiles on delete cascade, recipient uuid not null references profiles on delete cascade, body text not null check(char_length(trim(body)) between 1 and 2000), created_at timestamptz not null default now());

create function is_blocked(other uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from blocks where (blocker=auth.uid() and blocked=other) or (blocked=auth.uid() and blocker=other)) $$;
create function active() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where id=auth.uid() and not suspended) $$;

create function new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into profiles(id,handle,name) values(new.id, lower(new.raw_user_meta_data->>'handle'), new.raw_user_meta_data->>'handle'); return new; end $$;
create trigger on_signup after insert on auth.users for each row execute function new_user();

create function guard_post() returns trigger language plpgsql security definer set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtext(new.author::text));
 if (select count(*) from posts where author=new.author and created_at>now()-interval '1 minute')>=10 then raise exception 'Slow down: 10 posts a minute'; end if;
 if char_length(new.body)>280 and not (select verified from profiles where id=new.author) then raise exception 'Over 280 characters needs verification'; end if;
 return new; end $$;
create trigger guard_post before insert on posts for each row execute function guard_post();

create function guard_message() returns trigger language plpgsql security definer set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtext(new.sender::text));
 if (select count(*) from messages where sender=new.sender and created_at>now()-interval '1 minute')>=30 then raise exception 'Slow down'; end if;
 return new; end $$;
create trigger guard_message before insert on messages for each row execute function guard_message();

-- 5 reports hides a post until a moderator reviews it
create function auto_hide() returns trigger language plpgsql security definer set search_path=public as $$
begin if (select count(*) from reports where post_id=new.post_id)>=5 then update posts set hidden=true where id=new.post_id; end if; return new; end $$;
create trigger auto_hide after insert on reports for each row execute function auto_hide();

alter table profiles enable row level security; alter table billing enable row level security; alter table posts enable row level security; alter table likes enable row level security; alter table follows enable row level security; alter table blocks enable row level security; alter table reports enable row level security; alter table messages enable row level security;

-- Column grants stop users faking verification, authorship or dates
revoke all on profiles,billing,posts,likes,follows,blocks,reports,messages from anon,authenticated;
grant select on profiles,posts,likes,follows,blocks,messages to authenticated;
grant update(name,bio) on profiles to authenticated;
grant insert(body,parent_id), delete on posts to authenticated;
grant insert(post_id), delete on likes to authenticated;
grant insert(followee), delete on follows to authenticated;
grant insert(blocked), delete on blocks to authenticated;
grant insert(post_id) on reports to authenticated;
grant insert(recipient,body) on messages to authenticated;

create policy r on profiles for select using(true);
create policy u on profiles for update using(id=auth.uid());
create policy r on posts for select using(author=auth.uid() or (not hidden and not is_blocked(author) and exists(select 1 from profiles p where p.id=author and not suspended)));
create policy i on posts for insert with check(author=auth.uid() and active() and (parent_id is null or exists(select 1 from posts p where p.id=parent_id)));
create policy d on posts for delete using(author=auth.uid());
create policy r on likes for select using(true);
create policy i on likes for insert with check(user_id=auth.uid() and active() and exists(select 1 from posts where id=post_id));
create policy d on likes for delete using(user_id=auth.uid());
create policy r on follows for select using(true);
create policy i on follows for insert with check(follower=auth.uid() and active() and not is_blocked(followee));
create policy d on follows for delete using(follower=auth.uid());
create policy a on blocks for all using(blocker=auth.uid()) with check(blocker=auth.uid());
create policy i on reports for insert with check(reporter=auth.uid() and active());
create policy r on messages for select using(auth.uid() in(sender,recipient) and not is_blocked(case when sender=auth.uid() then recipient else sender end));
-- DMs only to people who follow you
create policy i on messages for insert with check(sender=auth.uid() and active() and not is_blocked(recipient) and exists(select 1 from follows where follower=recipient and followee=auth.uid()));
alter publication supabase_realtime add table messages;

-- Plan tiers and paid post editing
alter table profiles add column tier text check(tier in('basic','premium','premiumplus'));
create or replace function guard_post() returns trigger language plpgsql security definer set search_path=public as $$
declare paid boolean;
begin
 select tier is not null into paid from profiles where id=new.author;
 if char_length(new.body)>280 and not paid then raise exception 'Over 280 characters needs a paid plan'; end if;
 if tg_op='UPDATE' then
  if not paid or old.created_at<now()-interval '1 hour' or not active() then raise exception 'Editing needs a paid plan, within 1 hour of posting'; end if;
 else
  perform pg_advisory_xact_lock(hashtext(new.author::text));
  if (select count(*) from posts where author=new.author and created_at>now()-interval '1 minute')>=10 then raise exception 'Slow down: 10 posts a minute'; end if;
 end if;
 return new; end $$;
drop trigger guard_post on posts;
create trigger guard_post before insert or update of body on posts for each row execute function guard_post();
grant update(body) on posts to authenticated;
create policy u on posts for update to authenticated using(author=auth.uid());
revoke execute on function guard_post(),guard_message(),new_user(),auto_hide() from public,anon,authenticated;
revoke execute on function is_blocked(uuid),active() from public,anon;
grant execute on function is_blocked(uuid),active() to authenticated;

create function one_per_email() returns trigger language plpgsql security definer set search_path=public as $$
declare k text := regexp_replace(lower(new.email),'\+[^@]*@','@');
begin
 perform pg_advisory_xact_lock(hashtext(k));
 if exists(select 1 from auth.users where regexp_replace(lower(email),'\+[^@]*@','@')=k) then raise exception 'That email already has an account'; end if;
 return new; end $$;
revoke execute on function one_per_email() from public,anon,authenticated;
create trigger one_per_email before insert on auth.users for each row execute function one_per_email();

-- Automatic filtering (add terms in banned_terms) and account deletion
create table banned_terms(term text primary key check(char_length(term)>=3));
alter table banned_terms enable row level security;
revoke all on banned_terms from anon,authenticated;
insert into banned_terms values('kill yourself'),('go die'),('i will kill you'),('child porn');
create function moderate() returns trigger language plpgsql security definer set search_path=public as $$
declare j jsonb:=to_jsonb(new); t text:=regexp_replace(lower(concat_ws(' ',j->>'body',j->>'name',j->>'bio')),'\s+',' ','g');
begin
 if exists(select 1 from banned_terms where strpos(t,term)>0) then raise exception 'This breaks the NathChat rules and was not saved'; end if;
 return new; end $$;
create trigger moderate before insert or update of body on posts for each row execute function moderate();
create trigger moderate before insert on messages for each row execute function moderate();
create trigger moderate before insert or update of name,bio on profiles for each row execute function moderate();
create function delete_me() returns void language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from profiles where id=auth.uid() and tier is not null) then raise exception 'Cancel your subscription first'; end if;
 delete from auth.users where id=auth.uid();
end $$;
revoke execute on function moderate() from public,anon,authenticated;
revoke execute on function delete_me() from public,anon;
grant execute on function delete_me() to authenticated;

-- Profile links and images
alter table profiles add column website text check(website ~* '^https://[^\s]{3,100}$'), add column avatar text check(avatar like id::text||'/%'), add column banner text check(banner like id::text||'/%');
grant update(website,avatar,banner) on profiles to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('media','media',true,2097152,array['image/jpeg','image/png','image/webp']);
create policy media_own on storage.objects for all to authenticated using(bucket_id='media' and (storage.foldername(name))[1]=auth.uid()::text) with check(bucket_id='media' and (storage.foldername(name))[1]=auth.uid()::text and public.active());

-- Bookmarks, lists, communities
alter table likes add column created_at timestamptz not null default now();
alter table follows add column created_at timestamptz not null default now();
create table bookmarks(user_id uuid default auth.uid() references profiles on delete cascade, post_id bigint references posts on delete cascade, primary key(user_id,post_id));
create table lists(id bigint generated always as identity primary key, owner uuid not null default auth.uid() references profiles on delete cascade, name text not null check(char_length(name) between 1 and 40));
create table list_members(list_id bigint references lists on delete cascade, member uuid references profiles on delete cascade, primary key(list_id,member));
create table communities(id bigint generated always as identity primary key, owner uuid default auth.uid() references profiles on delete set null, name text unique not null check(char_length(name) between 3 and 40));
create table community_members(community_id bigint references communities on delete cascade, user_id uuid default auth.uid() references profiles on delete cascade, primary key(community_id,user_id));
alter table posts add column community_id bigint references communities on delete set null;
alter table bookmarks enable row level security; alter table lists enable row level security; alter table list_members enable row level security; alter table communities enable row level security; alter table community_members enable row level security;
revoke all on bookmarks,lists,list_members,communities,community_members from anon,authenticated;
grant select,delete on bookmarks,lists,list_members,communities,community_members to authenticated;
grant insert(post_id) on bookmarks to authenticated;
grant insert(name) on lists,communities to authenticated;
grant insert(list_id,member) on list_members to authenticated;
grant insert(community_id) on community_members to authenticated;
grant insert(community_id) on posts to authenticated;
create policy a on bookmarks for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy a on lists for all to authenticated using(owner=auth.uid()) with check(owner=auth.uid());
create policy a on list_members for all to authenticated using(exists(select 1 from lists where id=list_id and owner=auth.uid())) with check(exists(select 1 from lists where id=list_id and owner=auth.uid()));
create policy r on communities for select to authenticated using(true);
create policy i on communities for insert to authenticated with check(owner=auth.uid() and active());
create policy d on communities for delete to authenticated using(owner=auth.uid());
create policy r on community_members for select to authenticated using(true);
create policy i on community_members for insert to authenticated with check(user_id=auth.uid() and active());
create policy d on community_members for delete to authenticated using(user_id=auth.uid());
create trigger moderate before insert on communities for each row execute function moderate();
drop policy i on posts;
create policy i on posts for insert to authenticated with check(author=auth.uid() and active() and (parent_id is null or exists(select 1 from posts p where p.id=parent_id)) and (community_id is null or exists(select 1 from community_members m where m.community_id=posts.community_id and m.user_id=auth.uid())));
