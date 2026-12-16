-- The customer's purchase number, carried from the request onto each product it brought.
ALTER TABLE "ProductSubscription" ADD COLUMN "purchaseNumber" TEXT NOT NULL DEFAULT '';
