-- Who cancelled the order, so a buyer retry can finish their own cancellation
-- without treating a seller cancellation as the buyer's.
alter table order_flags
  add column if not exists cancelled_by text;
