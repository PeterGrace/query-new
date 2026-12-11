<!--
Acme Freight org pack: knowledge.md

Rendered into the chat, drill-down and dashboard prompts as
"## Organization knowledge". Facts about the fictional company that the
tables and semantic.yaml don't already carry.
-->
### The data ends on 2026-09-30

Facts cover 2025-01-01 to 2026-09-30 (shipments from bookings on 2024-12-01), and statuses are as of 2026-09-30. Treat 2026-09-30 as the latest complete day: "last month" is September 2026, "this year" is January to September 2026.

### Fiscal calendar

Acme's fiscal year starts on February 1 and is named by the year it ends in: FY2027 runs from 2026-02-01 to 2027-01-31, and FY2027-Q1 is February to April 2026. Use `ACME_FREIGHT.MARTS.DIM_CALENDAR` (FISCAL_YEAR, FISCAL_QUARTER) for fiscal periods; a plain "Q3" means the calendar quarter.

### Internal test accounts

Eight "Acme QA Test Account" rows (IS_TEST_ACCOUNT = TRUE, industry Internal) book real-looking shipments. Exclude them from every customer, shipment and revenue figure. The cube already does.

### Currency

All amounts are US dollars.
