-- The reason a buyer or seller gave when an order was cancelled.
alter table order_flags
  add column if not exists cancel_reason text;
