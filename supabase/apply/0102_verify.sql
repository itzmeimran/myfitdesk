-- Expect column_default = 50 and zero rows still at the old default of 30.
select column_name, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'user_preferences'
  and column_name = 'members_page_size';

select members_page_size, count(*) from public.user_preferences group by 1 order by 1;
