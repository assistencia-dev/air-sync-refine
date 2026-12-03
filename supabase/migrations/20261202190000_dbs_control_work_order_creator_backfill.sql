-- Reconstitui a autoria das OS antigas somente quando o evento inicial
-- coincide exatamente com created_at e há um único ator não nulo.
-- Migração idempotente: não substitui autoria já registrada e não infere
-- responsáveis a partir de atualizações ou conclusões posteriores.
begin;

with creation_actors as (
  select
    e.work_order_id,
    (array_agg(distinct e.actor_user_id))[1] as actor_user_id
  from public.dbs_control_work_order_events e
  join public.dbs_control_work_orders o
    on o.id = e.work_order_id
   and o.created_at = e.created_at
  where o.created_by_user_id is null
    and e.actor_user_id is not null
    and e.event_type in ('work_order_created', 'work_order_delta')
  group by e.work_order_id
  having count(distinct e.actor_user_id) = 1
)
update public.dbs_control_work_orders o
set created_by_user_id = creation_actors.actor_user_id
from creation_actors
where o.id = creation_actors.work_order_id
  and o.created_by_user_id is null;

commit;
