-- Razorpay Standard Checkout (the in-page modal) alongside the Payment Links
-- flow migration 0009 already built. Both collect into the *gym's own*
-- gateway account and both settle the same way — only a server-verified
-- signal ever flips payments.status, never the browser's own claim.
--
-- Checkout is order-based: the server creates an Order up front, the modal
-- collects against that order id, and Razorpay's webhook later reports the
-- payment against the same order id. So the order id is the join key
-- between a MyFitDesk payment row and everything Razorpay says about it —
-- without it stored, a `payment.captured` webhook arriving after the
-- payer's browser died has no way back to the row it belongs to.

alter table payments add column provider_order_id text;

-- Same partial-unique shape as payments_payment_link_id_uq (0009): an order
-- id belongs to exactly one payment row, and the overwhelming majority of
-- rows (every offline cash/UPI payment) leave it null.
create unique index payments_provider_order_id_uq on payments (provider_order_id)
  where provider_order_id is not null;
