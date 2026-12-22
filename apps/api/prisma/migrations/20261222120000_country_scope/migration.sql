-- v1.11: requests and installations are organised by country (shared/scope.ts).

-- Which countries an account works on, set by an administrator.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "countries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "allCountries" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "countriesSetAt" TIMESTAMP(3);

-- One spelling per country, so a country matches by its code: "UK" and
-- "United Kingdom" are GB. Values that are no known country are left as they are.

UPDATE "Project" SET "country" = CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END
WHERE "country" <> '' AND "country" <> CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END;

UPDATE "Installation" SET "country" = CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END
WHERE "country" <> '' AND "country" <> CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END;

UPDATE "Customer" SET "country" = CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END
WHERE "country" <> '' AND "country" <> CASE UPPER(TRIM("country"))
    WHEN 'UNITED KINGDOM' THEN 'GB'
    WHEN 'GERMANY' THEN 'DE'
    WHEN 'FRANCE' THEN 'FR'
    WHEN 'NETHERLANDS' THEN 'NL'
    WHEN 'SWITZERLAND' THEN 'CH'
    WHEN 'AUSTRIA' THEN 'AT'
    WHEN 'BELGIUM' THEN 'BE'
    WHEN 'SPAIN' THEN 'ES'
    WHEN 'UNITED STATES' THEN 'US'
    WHEN 'CANADA' THEN 'CA'
    WHEN 'UK' THEN 'GB'
    WHEN 'GREAT BRITAIN' THEN 'GB'
    WHEN 'ENGLAND' THEN 'GB'
    WHEN 'SCOTLAND' THEN 'GB'
    WHEN 'WALES' THEN 'GB'
    WHEN 'DEUTSCHLAND' THEN 'DE'
    WHEN 'HOLLAND' THEN 'NL'
    WHEN 'THE NETHERLANDS' THEN 'NL'
    WHEN 'USA' THEN 'US'
    WHEN 'UNITED STATES OF AMERICA' THEN 'US'
    WHEN 'SCHWEIZ' THEN 'CH'
    WHEN 'SUISSE' THEN 'CH'
    WHEN 'ÖSTERREICH' THEN 'AT'
    WHEN 'BELGIQUE' THEN 'BE'
    WHEN 'BELGIË' THEN 'BE'
    WHEN 'ESPAÑA' THEN 'ES'
    WHEN 'GB' THEN 'GB'
    WHEN 'DE' THEN 'DE'
    WHEN 'FR' THEN 'FR'
    WHEN 'NL' THEN 'NL'
    WHEN 'CH' THEN 'CH'
    WHEN 'AT' THEN 'AT'
    WHEN 'BE' THEN 'BE'
    WHEN 'ES' THEN 'ES'
    WHEN 'US' THEN 'US'
    WHEN 'CA' THEN 'CA'
    ELSE UPPER(TRIM("country")) END;


-- Nobody loses access with the upgrade. Requesters saw every request before:
-- they keep "All countries" until an administrator sets their countries.
-- Partners saw the countries their organisation's name was read as: they get
-- those countries as whole words of the name (shared/countriesNamedIn), never
-- a guess inside a word. countriesSetAt stays empty, so User management lists
-- them all for an administrator to confirm.
UPDATE "User" SET "allCountries" = true
WHERE 'Requester' = ANY("roles") AND "countriesSetAt" IS NULL AND cardinality("countries") = 0;

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])GB([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'DE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('DE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])DE([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'FR')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('FR' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])FR([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'NL')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('NL' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])NL([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CH')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CH' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])CH([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'AT')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('AT' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])AT([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'BE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('BE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])BE([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'ES')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('ES' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])ES([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'US')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('US' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])US([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CA')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CA' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])CA([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])UNITED KINGDOM([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'DE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('DE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])GERMANY([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'FR')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('FR' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])FRANCE([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'NL')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('NL' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])NETHERLANDS([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CH')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CH' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])SWITZERLAND([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'AT')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('AT' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])AUSTRIA([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'BE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('BE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])BELGIUM([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'ES')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('ES' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])SPAIN([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'US')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('US' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])UNITED STATES([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CA')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CA' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])CANADA([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])UK([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])GREAT BRITAIN([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])ENGLAND([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])SCOTLAND([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'GB')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('GB' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])WALES([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'DE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('DE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])DEUTSCHLAND([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'NL')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('NL' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])HOLLAND([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'NL')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('NL' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])THE NETHERLANDS([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'US')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('US' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])USA([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'US')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('US' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])UNITED STATES OF AMERICA([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CH')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CH' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])SCHWEIZ([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'CH')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('CH' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])SUISSE([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'AT')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('AT' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])ÖSTERREICH([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'BE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('BE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])BELGIQUE([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'BE')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('BE' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])BELGIË([^A-Z]|$)';

UPDATE "User" SET "countries" = array_append("countries", 'ES')
WHERE 'Partner' = ANY("roles") AND "countriesSetAt" IS NULL AND NOT ('ES' = ANY("countries"))
  AND UPPER("partner") ~ '(^|[^A-Z])ESPAÑA([^A-Z]|$)';
