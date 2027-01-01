-- AlterTable
CREATE SEQUENCE storesettings_id_seq;
ALTER TABLE "StoreSettings" ALTER COLUMN "id" SET DEFAULT nextval('storesettings_id_seq');
ALTER SEQUENCE storesettings_id_seq OWNED BY "StoreSettings"."id";
