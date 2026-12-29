-- Whether the seller has already been sent the buyer's cancellation reason.
-- A saved reason is not proof the message went out, and a retry should not send it twice.
alter table order_flags
  add column if not exists cancel_message_sent boolean not null default false;

-- Reasons saved before this column existed were already followed by that message attempt.
update order_flags
set cancel_message_sent = true
where cancel_reason is not null and cancel_reason <> '';
