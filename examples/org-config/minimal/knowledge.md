# Acme Freight

- Fiscal year starts February 1.
- Shipments with status `VOID` are test data; exclude them.
- "Carriers" are the trucking companies we dispatch to; "customers" are the shippers who book loads.
- Live load status is in `public.loads` on the dispatch database; `IN_TRANSIT` means picked up and not yet delivered.
