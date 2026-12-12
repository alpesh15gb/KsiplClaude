// Plain-data shapes the engine works on. Services map Prisma rows into these
// (Decimal -> number, Date -> ISODate) so every rule stays unit-testable.
import type { ISODate } from "./dates";

export type Portion = "FULL" | "FIRST_HALF" | "SECOND_HALF";
export type Category =
  | "CASUAL" | "SICK" | "EARNED" | "COMP_OFF" | "LOP" | "MATERNITY" | "PATERNITY"
  | "BEREAVEMENT" | "MARRIAGE" | "OPTIONAL_HOLIDAY" | "OTHER";
export type AccrualMethod = "YEARLY_UPFRONT" | "MONTHLY" | "QUARTERLY" | "PER_DAYS_WORKED" | "ON_EVENT" | "NONE";

export type LeaveTypeLite = { id: string; code: string; name: string; category: Category; isPaid: boolean; colour?: string };

/** LeavePolicyItem as numbers. Null = not set / no limit. */
export type PolicyRules = {
  accrualMethod: AccrualMethod;
  accrualDays: number;
  perDaysWorked: number | null;
  minDaysWorkedBeforeAccrual: number | null;
  maxBalance: number | null;
  carryForwardMax: number | null;
  lapseAtYearEnd: boolean;
  encashOnExit: boolean;
  encashOnExitMax: number | null;
  encashYearly: boolean;
  encashAboveDays: number | null;
  encashMaxPerYear: number | null;
  halfDayAllowed: boolean;
  minPerRequest: number | null;
  maxPerRequest: number | null;
  maxRequestsPerMonth: number | null;
  noticeDays: number;
  noticeAppliesAboveDays: number | null;
  backdateDays: number;
  postFactoDays: number | null;
  docRequiredAboveDays: number | null;
  docRequiredAlways: boolean;
  docGraceDays: number;
  reasonRequired: boolean;
  genders: string[];
  employmentTypeIds: string[];
  allowedInProbation: boolean;
  branchIds: string[];
  minServiceDays: number;
  sandwichRule: boolean;
  cannotClubWith: string[]; // leaveTypeIds
  advanceAllowedDays: number;
  useUpcomingAccrual: boolean;
  proRataJoiners: boolean;
  recoverOnExit: boolean;
  longLeaveThresholdDays: number | null;
  expiryDays: number | null;
  optionalQuota: number | null;
  perEventDays: number | null;
  oncePerEmployment: boolean;
  countsOffDays: boolean;
  hrApproves: boolean;
};

export type OffKind = "WEEKLY_OFF" | "HOLIDAY";

export type DayLine = {
  date: ISODate;
  portion: Portion;
  /** 0, 0.5 or 1 */
  countedDays: number;
  isOff: boolean;
  offKind?: OffKind;
  offLabel?: string;
  isSandwich: boolean;
};

export type Issue = {
  code: string;
  message: string;
  field?: "type" | "dates" | "fromPortion" | "toPortion" | "reason" | "document" | "balance";
  /** HR can apply anyway (notice and back-dating windows) */
  overridable?: boolean;
  /** Link target for "see the existing request" */
  requestId?: string;
};

export type EmployeeLite = {
  id: string;
  gender: string | null;
  employmentTypeId: string | null;
  inProbation: boolean;
  branchId: string | null;
  departmentId?: string | null;
  designationLevel?: number | null;
  gradeId?: string | null;
  dateOfJoining: ISODate | null;
  dateOfExit?: ISODate | null;
};
