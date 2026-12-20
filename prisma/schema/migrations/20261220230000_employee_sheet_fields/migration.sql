-- Employee Excel import/export: PF member ID and salary payment mode.
ALTER TABLE "Employee" ADD COLUMN "pfMemberId" TEXT;
ALTER TABLE "Employee" ADD COLUMN "paymentMode" "PaymentMode";
