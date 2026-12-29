// HRMS API v1 contract: Tasks & timesheets (spec §7, §8). zod only, shared
// with the mobile app. Timestamps are ISO 8601 UTC ("2026-12-10T13:00:00.000Z");
// calendar dates are "YYYY-MM-DD" (IST calendar day); times of day are "HH:mm"
// in IST. Minutes are whole numbers (90 = 1h 30m).
import { z } from "zod";

// ─── Enums ─────────────────────────────────────────────────────────────────

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "BLOCKED", "DONE", "VERIFIED", "CANCELLED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["LOW", "NORMAL", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_ORIGINS = ["ASSIGNED", "PERSONAL", "PROPOSED", "RECURRING", "IMPORTED"] as const;
export const TASK_BLOCKED_REASONS = ["WAITING_MATERIAL", "WAITING_DRAWING", "WAITING_CLIENT", "SITE_NOT_ACCESSIBLE", "NEED_HELP", "OTHER"] as const;
export type TaskBlockedReason = (typeof TASK_BLOCKED_REASONS)[number];
/** MISSED is set by the system only (recurring "mark as missed"). */
export const TASK_CANCEL_REASONS = ["NOT_NEEDED", "DUPLICATE", "WRONG_PERSON", "MISSED", "OTHER"] as const;
export const TASK_USER_CANCEL_REASONS = ["NOT_NEEDED", "DUPLICATE", "WRONG_PERSON", "OTHER"] as const;
export const TASK_REOPEN_REASONS = ["Incomplete", "Quality issue", "Wrong item", "Other"] as const;
export const TASK_REASSIGN_REASONS = ["On leave", "Workload", "Skill", "Other"] as const;
export const TASK_DUE_CHIPS = ["TODAY", "TOMORROW", "THIS_WEEK", "PICK"] as const;
export const TASK_PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "custom"] as const;
export type TaskPeriod = (typeof TASK_PERIODS)[number];
export const TASK_ATTACHMENT_PURPOSES = ["REFERENCE", "PROOF"] as const;
export const TASK_PROPOSAL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export const TASK_BOARD_STATUS_FILTERS = ["done", "pending", "in_progress", "blocked", "overdue", "awaiting"] as const;
export const TASK_HISTORY_EVENTS = [
  "CREATED", "STATUS_CHANGED", "REASSIGNED", "DUE_CHANGED", "CARRIED_FORWARD", "EDITED",
  "VERIFIED", "REOPENED", "CANCELLED", "RESTORED", "PROPOSAL_APPROVED", "PROPOSAL_REJECTED",
] as const;
export const TASK_COMMENT_KINDS = ["COMMENT", "PROOF_NOTE", "BLOCK_NOTE", "REOPEN_NOTE"] as const;
export const TASK_WARNING_KINDS = ["leave", "pending_leave", "holiday", "week_off"] as const;
export const TASK_RECURRENCE_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export const TASK_TEMPLATE_SCOPES = ["PERSONAL", "DEPARTMENT", "COMPANY"] as const;
export const TASK_VERIFICATION_MODES = ["OFF", "OPTIONAL", "REQUIRED"] as const;

export const TIMESHEET_STATUSES = ["DRAFT", "SUBMITTED", "RETURNED", "APPROVED", "WITHDRAWN"] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];
export const TIMESHEET_MODES = ["OFF", "TASK", "DAILY_SUMMARY", "SITE", "QS"] as const;
export const TIMESHEET_PERIODS = ["WEEKLY", "DAILY"] as const;
export const TIMESHEET_GAP_FLAGS = ["ok", "amber", "red", "incomplete", "none"] as const;
export const TIMESHEET_ENTRY_SOURCES = ["MANUAL", "TASK_DONE", "SUGGESTED", "COPIED", "TEAM_ENTRY", "ADJUSTMENT"] as const;

export const TASK_JOBS = ["recurring", "eod", "md-daily", "md-weekly", "overdue", "qs-alerts", "all"] as const;
export type TaskJob = (typeof TASK_JOBS)[number];

// ─── Building blocks ───────────────────────────────────────────────────────

const id = z.string().trim().min(1).max(40);
const isoDateTime = z.string();
const isoDate = z.string();
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10.");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 18:30.");
const clientAt = z.iso.datetime({ offset: true, message: "Send the device time as an ISO timestamp." }).nullish();
/** Query-string boolean: "true"/"1" or "false"/"0". */
const qBool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

export const TaskPersonSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(), // preferred name if set, else full name
  photoUrl: z.string().nullable(),
  designation: z.string().nullable(),
  department: z.string().nullable(),
});
export type TaskPerson = z.infer<typeof TaskPersonSchema>;

export const TaskProjectRefSchema = z.object({ id: z.string(), code: z.string(), name: z.string() });
export const TaskCategoryRefSchema = z.object({ id: z.string(), name: z.string(), colour: z.string() });

// ─── Task list item and detail ─────────────────────────────────────────────

export const TaskListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  statusLabel: z.string(),
  priority: z.enum(TASK_PRIORITIES),
  origin: z.enum(TASK_ORIGINS),
  /** Current due (moves with carry forward / extend). Null only for personal tasks without a due. */
  dueAt: isoDateTime.nullable(),
  /** Due at creation; on-time % and delay are measured against it. */
  originalDueAt: isoDateTime.nullable(),
  startDate: isoDate.nullable(),
  startedAt: isoDateTime.nullable(),
  doneAt: isoDateTime.nullable(),
  verifiedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  /** Not opened by the assignee yet ("New" section). */
  isNew: z.boolean(),
  isOverdue: z.boolean(),
  isDueSoon: z.boolean(),
  isDoneLate: z.boolean(),
  /** "Done 1 day late" / "Done 3h late". */
  lateLabel: z.string().nullable(),
  awaitingCheck: z.boolean(),
  assignee: TaskPersonSchema.nullable(),
  assignedBy: TaskPersonSchema.nullable(),
  project: TaskProjectRefSchema.nullable(),
  category: TaskCategoryRefSchema.nullable(),
  checklist: z.object({ done: z.number().int(), total: z.number().int() }),
  attachmentCount: z.number().int(),
  commentCount: z.number().int(),
  proofRequired: z.boolean(),
  checklistRequired: z.boolean(),
  verificationRequired: z.boolean(),
  blockedReason: z.enum(TASK_BLOCKED_REASONS).nullable(),
  blockedReasonLabel: z.string().nullable(),
  blockedNote: z.string().nullable(),
  blockedAt: isoDateTime.nullable(),
  cancelReason: z.enum(TASK_CANCEL_REASONS).nullable(),
  carryForwardCount: z.number().int(),
  reopenCount: z.number().int(),
  estimatedMinutes: z.number().int().nullable(),
  loggedMinutes: z.number().int(),
  batchId: z.string().nullable(),
  proposalStatus: z.enum(TASK_PROPOSAL_STATUSES).nullable(),
  isPrivate: z.boolean(),
  isRecurring: z.boolean(),
});
export type TaskListItem = z.infer<typeof TaskListItemSchema>;

export const MyTasksResponseSchema = z.object({
  new: z.array(TaskListItemSchema),
  /** Overdue first, then due today by time, then started tasks due later, then Blocked. */
  today: z.array(TaskListItemSchema),
  upcoming: z.array(TaskListItemSchema),
  /** Last 30 days, newest first. */
  done: z.array(TaskListItemSchema),
  counts: z.object({ new: z.number().int(), today: z.number().int(), upcoming: z.number().int(), done: z.number().int(), blocked: z.number().int(), overdue: z.number().int() }),
});
export type MyTasksResponse = z.infer<typeof MyTasksResponseSchema>;

export const TaskAccessSchema = z.object({
  isAssignee: z.boolean(),
  isAssigner: z.boolean(),
  isVerifier: z.boolean(),
  isManagerInScope: z.boolean(),
  /** MD / HR / Auditor looking at another team: read-only. */
  readOnly: z.boolean(),
  canEdit: z.boolean(),
  canVerify: z.boolean(),
  canReassign: z.boolean(),
  canCancel: z.boolean(),
  canComment: z.boolean(),
});

export const TaskChecklistItemSchema = z.object({ id: z.string(), text: z.string(), position: z.number().int(), isDone: z.boolean(), doneAt: isoDateTime.nullable() });
export type TaskChecklistItem = z.infer<typeof TaskChecklistItemSchema>;

export const TaskAttachmentSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  purpose: z.enum(TASK_ATTACHMENT_PURPOSES),
  capturedAt: isoDateTime.nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  fromCamera: z.boolean(),
  uploadedById: z.string().nullable(),
  commentId: z.string().nullable(),
  createdAt: isoDateTime.nullable(),
  /** GET this path (with the Bearer token) for the bytes. */
  url: z.string(),
});
export type TaskAttachment = z.infer<typeof TaskAttachmentSchema>;

export const TaskCommentSchema = z.object({
  id: z.string(),
  kind: z.enum(TASK_COMMENT_KINDS),
  body: z.string(),
  author: TaskPersonSchema.nullable(),
  mentionedIds: z.array(z.string()),
  createdAt: isoDateTime,
  clientAt: isoDateTime.nullable(),
  attachments: z.array(z.object({ id: z.string(), fileName: z.string(), mimeType: z.string(), sizeBytes: z.number().int(), purpose: z.enum(TASK_ATTACHMENT_PURPOSES), url: z.string() })),
});
export type TaskComment = z.infer<typeof TaskCommentSchema>;

export const TaskHistoryItemSchema = z.object({
  id: z.string(),
  event: z.enum(TASK_HISTORY_EVENTS),
  fromStatus: z.enum(TASK_STATUSES).nullable(),
  toStatus: z.enum(TASK_STATUSES).nullable(),
  fromAssignee: TaskPersonSchema.nullable(),
  toAssignee: TaskPersonSchema.nullable(),
  fromDueAt: isoDateTime.nullable(),
  toDueAt: isoDateTime.nullable(),
  reason: z.string().nullable(),
  /** Null = the system (recurring job, missed). */
  actor: TaskPersonSchema.nullable(),
  at: isoDateTime,
  clientAt: isoDateTime.nullable(),
});

export const TaskDetailSchema = z.object({
  task: TaskListItemSchema.extend({
    description: z.string().nullable(),
    verifier: TaskPersonSchema.nullable(),
    teamManager: TaskPersonSchema.nullable(),
    cancelNote: z.string().nullable(),
    cancelledAt: isoDateTime.nullable(),
    statusBeforeCancel: z.enum(TASK_STATUSES).nullable(),
    proposalNote: z.string().nullable(),
  }),
  access: TaskAccessSchema,
  checklist: z.array(TaskChecklistItemSchema),
  comments: z.array(TaskCommentSchema),
  attachments: z.array(TaskAttachmentSchema),
  history: z.array(TaskHistoryItemSchema),
  /** Other copies of a multi-assign batch. */
  batch: z.array(z.object({ id: z.string(), status: z.enum(TASK_STATUSES), assignee: TaskPersonSchema.nullable() })),
});
export type TaskDetail = z.infer<typeof TaskDetailSchema>;

// ─── Create, edit, status ──────────────────────────────────────────────────

export const TaskDueInputSchema = z
  .object({ chip: z.enum(TASK_DUE_CHIPS), date: dateKey.optional(), time: hhmm.optional() })
  .refine((v) => v.chip !== "PICK" || !!v.date, { path: ["date"], message: "Pick a due date." });
export type TaskDueInput = z.infer<typeof TaskDueInputSchema>;

export const TaskRecurrenceInputSchema = z.object({
  frequency: z.enum(TASK_RECURRENCE_FREQUENCIES),
  /** ISO weekdays, 1 = Monday … 7 = Sunday (weekly). */
  byWeekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  byMonthDay: z.number().int().min(1).max(31).nullish(),
  interval: z.number().int().min(1).max(12).optional(),
  endDate: dateKey.nullish(),
});

export const CreateTaskRequestSchema = z
  .object({
    title: z.string().trim().min(3, "Title needs 3 to 150 characters.").max(150, "Title needs 3 to 150 characters."),
    description: z.string().max(2000, "Description can be at most 2,000 characters.").nullish(),
    /** One task is created per person (max 200). Ignored for personal / proposed tasks. */
    assigneeIds: z.array(id).max(200, "You can assign to at most 200 people at once.").default([]),
    /** Default: Today at the assignee's shift end. Personal tasks may have no due. */
    due: TaskDueInputSchema.nullish(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    projectId: id.nullish(),
    categoryId: id.nullish(),
    estimatedMinutes: z.number().int().min(0).max(200 * 60, "Estimate can be at most 200 hours.").nullish(),
    checklist: z.array(z.string().trim().min(1).max(200)).max(30, "A checklist can have at most 30 items.").optional(),
    checklistRequired: z.boolean().optional(),
    proofRequired: z.boolean().optional(),
    verificationRequired: z.boolean().optional(),
    startDate: dateKey.nullish(),
    templateId: id.nullish(),
    /** A private task for myself. */
    personal: z.boolean().optional(),
    /** A task for myself sent to my manager for approval. */
    propose: z.boolean().optional(),
    recurrence: TaskRecurrenceInputSchema.nullish(),
    saveAsTemplate: z.object({ name: z.string().trim().min(1).max(80), scope: z.enum(TASK_TEMPLATE_SCOPES).optional() }).nullish(),
    /** Assign even when someone is on leave / holiday / week off on the due date. */
    force: z.boolean().optional(),
    clientAt,
  })
  .refine((v) => v.personal || v.propose || v.assigneeIds.length > 0, { path: ["assigneeIds"], message: "Pick at least one person." });
export type CreateTaskRequest = z.input<typeof CreateTaskRequestSchema>;

export const TaskAssignWarningSchema = z.object({ employeeId: z.string(), name: z.string(), kind: z.enum(TASK_WARNING_KINDS), date: isoDate });

export const CreateTaskResponseSchema = z.object({
  /** False when warnings need a decision: send again with force: true, or change the date / people. */
  created: z.boolean(),
  needsConfirmation: z.boolean(),
  batchId: z.string().nullable(),
  taskIds: z.array(z.string()),
  warnings: z.array(TaskAssignWarningSchema),
  recurrenceRuleId: z.string().nullable(),
  templateId: z.string().nullable(),
  /** POST /tasks/undo with taskIds works until this time (5 minutes). */
  undoUntil: isoDateTime.nullable(),
  message: z.string(),
});
export type CreateTaskResponse = z.infer<typeof CreateTaskResponseSchema>;

export const TaskUndoRequestSchema = z.object({ taskIds: z.array(id).min(1).max(200) });

export const TaskEditRequestSchema = z
  .strictObject({
    title: z.string().trim().min(3).max(150).optional(),
    description: z.string().max(2000).nullable().optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
    projectId: id.nullable().optional(),
    categoryId: id.nullable().optional(),
    estimatedMinutes: z.number().int().min(0).max(200 * 60).nullable().optional(),
    proofRequired: z.boolean().optional(),
    verificationRequired: z.boolean().optional(),
    /** Apply to every open copy of the batch. */
    applyToBatch: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "applyToBatch"), { message: "Send at least one field to change." });
export type TaskEditRequest = z.infer<typeof TaskEditRequestSchema>;

export const TaskStatusRequestSchema = z
  .object({
    to: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]),
    blockedReason: z.enum(TASK_BLOCKED_REASONS).optional(),
    note: z.string().trim().max(1000).nullish(),
    /** Device time of the action (offline queue). */
    clientAt,
    /** "Log time?" on Done: minutes to log for today. */
    logMinutes: z.number().int().min(15).max(1440).nullish(),
  })
  .refine((v) => v.to !== "BLOCKED" || !!v.blockedReason, { path: ["blockedReason"], message: "Pick why it's blocked." });
export type TaskStatusRequest = z.infer<typeof TaskStatusRequestSchema>;

export const TaskReopenRequestSchema = z.object({
  reason: z.string().trim().min(1, "Pick a reason.").max(100),
  note: z.string().trim().max(1000).nullish(),
  due: TaskDueInputSchema.nullish(),
});
export const TaskReassignRequestSchema = z.object({ toEmployeeId: id, reason: z.string().trim().max(200).nullish() });
export const TaskCancelRequestSchema = z
  .object({ reason: z.enum(TASK_USER_CANCEL_REASONS, { message: "Pick a reason." }), note: z.string().trim().max(500).nullish() })
  .refine((v) => v.reason !== "OTHER" || !!v.note, { path: ["note"], message: "Add a short note for Other." });
export const TaskChecklistAddRequestSchema = z.object({ text: z.string().trim().min(1, "Type the item.").max(200) });
export const TaskChecklistToggleRequestSchema = z.object({ done: z.boolean().optional() });
export const TaskCommentRequestSchema = z.object({
  body: z.string().max(2000).default(""),
  mentions: z.array(id).max(20).optional(),
  /** Ids of attachments uploaded first with POST /tasks/:id/attachments. */
  attachmentIds: z.array(id).max(10).optional(),
  clientAt,
});

/** JSON fallback for uploads (multipart/form-data is preferred). */
export const TaskAttachmentJsonRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(120),
  dataBase64: z.string().min(1),
  purpose: z.enum(TASK_ATTACHMENT_PURPOSES).default("REFERENCE"),
  capturedAt: z.iso.datetime({ offset: true }).nullish(),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  fromCamera: z.boolean().default(false),
});

export const TaskMutationResponseSchema = z.object({ task: TaskListItemSchema, message: z.string() });
export type TaskMutationResponse = z.infer<typeof TaskMutationResponseSchema>;
export const TaskCountResponseSchema = z.object({ count: z.number().int(), message: z.string() });
export type TaskCountResponse = z.infer<typeof TaskCountResponseSchema>;

// ─── Bulk ──────────────────────────────────────────────────────────────────

export const TaskIdsRequestSchema = z.object({ taskIds: z.array(id).min(1, "Pick at least one task.").max(200) });
export const TaskExtendDueRequestSchema = z.object({ taskIds: z.array(id).min(1).max(200), date: dateKey, time: hhmm.nullish() });

// ─── Board, summary, roll-up, digest (spec §7.8) ───────────────────────────

export const WorkMetricsSchema = z.object({
  assigned: z.number().int(),
  done: z.number().int(),
  open: z.number().int(),
  olderOverdue: z.number().int(),
  pending: z.number().int(),
  overdue: z.number().int(),
  blocked: z.number().int(),
  inProgress: z.number().int(),
  doneOnTime: z.number().int(),
  onTimePct: z.number().int().nullable(),
  completionPct: z.number().int().nullable(),
  avgDelayHours: z.number().nullable(),
  alsoCompleted: z.number().int(),
  verified: z.number().int(),
  verifiedPct: z.number().int().nullable(),
  upcoming: z.number().int(),
});
export type WorkMetrics = z.infer<typeof WorkMetricsSchema>;

export const WorkPeriodSchema = z.object({ key: z.enum(TASK_PERIODS), label: z.string(), from: isoDate, to: isoDate });

const periodQuery = {
  period: z.enum(TASK_PERIODS).default("today"),
  /** Needed with period=custom (up to 366 days). */
  from: dateKey.optional(),
  to: dateKey.optional(),
};
const customRefine = <T extends { period: string; from?: string; to?: string }>(v: T) => v.period !== "custom" || (!!v.from && !!v.to);

export const TaskBoardQuerySchema = z
  .object({
    ...periodQuery,
    scope: z.enum(["direct", "all"]).default("direct"),
    /** MD / HR / a manager above: this manager's board (read-only unless in your tree). */
    manager: id.optional(),
    projectId: id.optional(),
    categoryId: id.optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    person: id.optional(),
    assignedByMe: qBool.optional(),
    status: z.enum(TASK_BOARD_STATUS_FILTERS).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(500).default(100),
  })
  .refine(customRefine, { path: ["from"], message: "Send from and to for a custom period." });
export type TaskBoardQuery = z.input<typeof TaskBoardQuerySchema>;

export const WorkPersonRowSchema = z.object({
  person: TaskPersonSchema,
  metrics: WorkMetricsSchema,
  todo: z.number().int(),
  badges: z.array(z.enum(["not_punched", "on_leave", "week_off"])),
  isManager: z.boolean(),
});

export const TaskBoardResponseSchema = z.object({
  period: WorkPeriodSchema,
  total: WorkMetricsSchema,
  people: z.array(WorkPersonRowSchema),
  /** One page of tasks: overdue first, then by due. */
  tasks: z.array(TaskListItemSchema),
  readOnly: z.boolean(),
  manager: TaskPersonSchema.nullable(),
  scopeSize: z.number().int(),
  asAt: isoDateTime,
});
export type TaskBoardResponse = z.infer<typeof TaskBoardResponseSchema>;
export const TaskPageMetaSchema = z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(), hasMore: z.boolean() });

export const WorkRollupRowSchema = z.object({
  manager: TaskPersonSchema,
  teamSize: z.number().int(),
  presentPct: z.number().int().nullable(),
  metrics: WorkMetricsSchema,
  prevCompletion: z.number().int().nullable(),
  trend: z.enum(["up", "down", "flat"]).nullable(),
  subManagers: z.number().int(),
});
export const WorkDepartmentRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  depth: z.number().int(),
  headcount: z.number().int(),
  metrics: WorkMetricsSchema,
  trend: z.enum(["up", "down", "flat"]).nullable(),
});

export const TaskSummaryQuerySchema = z.object({ date: dateKey.optional(), manager: id.optional() });
export const TaskSummaryResponseSchema = z.object({
  date: isoDate,
  headline: z.string(),
  allClear: z.boolean(),
  total: WorkMetricsSchema,
  people: z.array(WorkPersonRowSchema),
  pendingGroups: z.array(
    z.object({
      person: TaskPersonSchema,
      today: z.array(TaskListItemSchema.extend({ daysOverdue: z.number().int() })),
      older: z.array(TaskListItemSchema.extend({ daysOverdue: z.number().int() })),
    }),
  ),
  done: z.array(TaskListItemSchema),
  /** One line per sub-manager's team. */
  subTeams: z.array(WorkRollupRowSchema),
  readOnly: z.boolean(),
  /** The stored 7 pm snapshot for that day, when one exists. */
  snapshot: z.object({ id: z.string(), headline: z.string(), generatedAt: isoDateTime, sentAt: isoDateTime.nullable(), actedAt: isoDateTime.nullable() }).nullable(),
});
export type TaskSummaryResponse = z.infer<typeof TaskSummaryResponseSchema>;

export const TaskRollupQuerySchema = z
  .object({
    ...periodQuery,
    view: z.enum(["manager", "department"]).default("manager"),
    /** Every manager in the company (MD/HR), not just those directly under me. */
    all: qBool.optional(),
    /** Drill: managers directly under this person. */
    under: id.optional(),
  })
  .refine(customRefine, { path: ["from"], message: "Send from and to for a custom period." });
export const TaskRollupResponseSchema = z.object({
  period: WorkPeriodSchema,
  view: z.enum(["manager", "department"]),
  company: WorkMetricsSchema.nullable(),
  companyTrend: z.enum(["up", "down", "flat"]).nullable(),
  presentPct: z.number().int().nullable(),
  managers: z.array(WorkRollupRowSchema),
  departments: z.array(WorkDepartmentRowSchema),
});
export type TaskRollupResponse = z.infer<typeof TaskRollupResponseSchema>;

export const TaskDigestQuerySchema = z.object({ kind: z.enum(["daily", "weekly"]).default("daily") });
export const TaskDigestResponseSchema = z.object({
  kind: z.enum(["daily", "weekly"]),
  period: WorkPeriodSchema,
  headline: z.string(),
  company: WorkMetricsSchema,
  companyTrend: z.enum(["up", "down", "flat"]).nullable(),
  managers: z.array(WorkRollupRowSchema),
  departments: z.array(WorkDepartmentRowSchema),
  attention: z.object({
    oldestOverdue: z.array(z.object({ id: z.string(), title: z.string(), dueAt: isoDateTime.nullable(), originalDueAt: isoDateTime.nullable(), status: z.enum(TASK_STATUSES), daysOverdue: z.number().int(), assignee: TaskPersonSchema.nullable() })),
    blocked: z.array(z.object({ id: z.string(), title: z.string(), blockedAt: isoDateTime.nullable(), blockedReason: z.enum(TASK_BLOCKED_REASONS).nullable(), blockedReasonLabel: z.string().nullable(), assignee: TaskPersonSchema.nullable() })),
    /** Supervisors who took no action on yesterday's summary while tasks were pending. */
    noAction: z.array(TaskPersonSchema),
  }),
});
export type TaskDigestResponse = z.infer<typeof TaskDigestResponseSchema>;

// ─── Proposals ─────────────────────────────────────────────────────────────

export const TaskProposalDecisionRequestSchema = z
  .object({
    taskId: id,
    decision: z.enum(["approve", "reject"], { message: "Send approve or reject." }),
    reason: z.string().trim().max(500).nullish(),
    dueAt: z.iso.datetime({ offset: true }).nullish(),
    priority: z.enum(TASK_PRIORITIES).optional(),
  })
  .refine((v) => v.decision === "approve" || !!v.reason, { path: ["reason"], message: "Add a reason." });

// ─── Assign form options ───────────────────────────────────────────────────

export const TaskOptionsQuerySchema = z.object({ q: z.string().trim().max(100).optional() });
export const TaskTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(TASK_TEMPLATE_SCOPES),
  title: z.string(),
  description: z.string().nullable(),
  categoryId: z.string().nullable(),
  priority: z.enum(TASK_PRIORITIES),
  dueRule: z.unknown(),
  estimatedMinutes: z.number().int().nullable(),
  checklist: z.array(z.string()),
  proofRequired: z.boolean(),
  verificationRequired: z.boolean(),
  defaultProjectId: z.string().nullable(),
  defaultAssigneeIds: z.array(z.string()),
  useCount: z.number().int(),
});
export const TaskOptionsResponseSchema = z.object({
  canAssign: z.boolean(),
  /** MD: anyone in the company. */
  companyWide: z.boolean(),
  /** Assignable people: recent first, then by name. */
  people: z.array(TaskPersonSchema.extend({ recent: z.boolean() })),
  /** True when the list was cut (large company): search with ?q=. */
  peopleTruncated: z.boolean(),
  recentIds: z.array(z.string()),
  projects: z.array(TaskProjectRefSchema),
  categories: z.array(TaskCategoryRefSchema.extend({ defaultProofRequired: z.boolean(), verificationMode: z.enum(TASK_VERIFICATION_MODES).nullable() })),
  templates: z.array(TaskTemplateSchema),
  settings: z.object({
    verificationMode: z.enum(TASK_VERIFICATION_MODES),
    projectRequired: z.boolean(),
    proofCameraOnly: z.boolean(),
    defaultDueTime: z.string(),
    dueSoonMinutes: z.number().int(),
    canSaveSharedTemplates: z.boolean(),
  }),
  reasons: z.object({
    blocked: z.array(z.object({ key: z.enum(TASK_BLOCKED_REASONS), label: z.string() })),
    cancel: z.array(z.object({ key: z.enum(TASK_USER_CANCEL_REASONS), label: z.string() })),
    reopen: z.array(z.string()),
    reassign: z.array(z.string()),
  }),
});
export type TaskOptionsResponse = z.infer<typeof TaskOptionsResponseSchema>;

// ─── Notifications (bell) ──────────────────────────────────────────────────

export const WorkNotificationSchema = z.object({
  id: z.string(),
  kind: z.string(), // "task.assigned", "task.blocked", "timesheet.returned", ...
  title: z.string(),
  body: z.string().nullable(),
  /** Web path; mobile maps it to a screen ("/tasks/<id>" -> task detail). */
  href: z.string().nullable(),
  taskId: z.string().nullable(),
  count: z.number().int(),
  read: z.boolean(),
  createdAt: isoDateTime,
});
export type WorkNotification = z.infer<typeof WorkNotificationSchema>;
export const WorkNotificationsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });
export const WorkNotificationsReadRequestSchema = z.object({ ids: z.array(id).max(200).optional() });

// ─── Timesheets (spec §8) ──────────────────────────────────────────────────

export const TimesheetWeekQuerySchema = z.object({ date: dateKey.optional(), employee: id.optional() });

export const TimesheetDaySchema = z.object({
  date: isoDate,
  loggedMinutes: z.number().int(),
  /** From attendance punches (last - first); null when no punches. */
  deviceMinutes: z.number().int().nullable(),
  firstIn: z.string().nullable(),
  lastOut: z.string().nullable(),
  incomplete: z.boolean(),
  weekOff: z.boolean(),
  future: z.boolean(),
  flag: z.enum(TIMESHEET_GAP_FLAGS),
});

export const TimesheetEntrySchema = z.object({
  id: z.string(),
  workDate: isoDate,
  minutes: z.number().int(),
  note: z.string().nullable(),
  source: z.enum(TIMESHEET_ENTRY_SOURCES),
  approverComment: z.string().nullable(),
  task: z.object({ id: z.string(), title: z.string(), status: z.enum(TASK_STATUSES) }).nullable(),
  projectId: z.string().nullable(),
  activity: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  billable: z.boolean().nullable(),
  /** QS mode: kind of QS work (RA_BILL, WORK_ORDER, ...), the register item and the stage this line moved it to. */
  qsKind: z.string().nullable().optional(),
  qsStage: z.string().nullable().optional(),
  qsItem: z.object({ id: z.string(), kind: z.string(), refNo: z.string().nullable(), title: z.string(), stage: z.string() }).nullable().optional(),
});
export type TimesheetEntry = z.infer<typeof TimesheetEntrySchema>;

export const TimesheetWeekResponseSchema = z.object({
  person: TaskPersonSchema,
  range: z.object({ from: isoDate, to: isoDate, days: z.array(isoDate) }),
  policy: z.object({ mode: z.enum(TIMESHEET_MODES), period: z.enum(TIMESHEET_PERIODS), amberGapMinutes: z.number().int(), redOverMinutes: z.number().int(), requireNoteOnRed: z.boolean() }),
  sheet: z
    .object({ id: z.string(), status: z.enum(TIMESHEET_STATUSES), totalMinutes: z.number().int(), submittedAt: isoDateTime.nullable(), approvedAt: isoDateTime.nullable(), approverComment: z.string().nullable(), employeeNote: z.string().nullable(), round: z.number().int() })
    .nullable(),
  status: z.enum(TIMESHEET_STATUSES),
  editable: z.boolean(),
  role: z.object({ self: z.boolean(), manager: z.boolean(), hr: z.boolean(), canEdit: z.boolean(), canApprove: z.boolean(), canUnlock: z.boolean() }),
  days: z.array(TimesheetDaySchema),
  entries: z.array(TimesheetEntrySchema),
  /** Tasks worked on this period with no time logged yet. */
  suggestions: z.array(z.object({ id: z.string(), title: z.string(), status: z.enum(TASK_STATUSES), projectId: z.string().nullable(), doneAt: isoDateTime.nullable(), startedAt: isoDateTime.nullable() })),
  projects: z.array(TaskProjectRefSchema.extend({ status: z.string() })),
  activities: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), billable: z.boolean() })),
  approver: TaskPersonSchema.nullable(),
  totals: z.object({ logged: z.number().int(), device: z.number().int(), flags: z.number().int() }),
  today: isoDate,
});
export type TimesheetWeekResponse = z.infer<typeof TimesheetWeekResponseSchema>;

const entryFields = {
  workDate: dateKey,
  /** Whole minutes (min 15), or send `hours` as typed: "1.5", "1:30", "90m", "2h". */
  minutes: z.number().int().min(1).max(1440).optional(),
  hours: z.string().trim().min(1).max(10).optional(),
  taskId: id.nullish(),
  projectId: id.nullish(),
  activityTypeId: id.nullish(),
  note: z.string().trim().max(500).nullish(),
  billable: z.boolean().nullish(),
  /** QS mode only. */
  qsKind: z.string().trim().max(30).nullish(),
  qsItemId: id.nullish(),
  qsStage: z.string().trim().max(30).nullish(),
};
export const TimesheetEntryRequestSchema = z
  .object({ ...entryFields, /** Manager logging for a team member. */ employeeId: id.nullish() })
  .refine((v) => v.minutes !== undefined || v.hours !== undefined, { path: ["minutes"], message: "Enter the hours." });
export type TimesheetEntryRequest = z.input<typeof TimesheetEntryRequestSchema>;
export const TimesheetEntryPatchSchema = z
  .strictObject({ ...entryFields, workDate: dateKey.optional() })
  .refine((v) => Object.keys(v).length > 0, { message: "Send at least one field to change." });

export const TimesheetDateRequestSchema = z.object({ date: dateKey.optional() });
export const TimesheetSubmitRequestSchema = z.object({ date: dateKey.optional(), note: z.string().trim().max(1000).nullish() });
export const TimesheetDecisionRequestSchema = z
  .object({
    decision: z.enum(["approve", "reject", "return"], { message: "Send approve or reject." }),
    comment: z.string().trim().max(1000).nullish(),
    /** Entry id -> comment on that line. */
    entryComments: z.record(z.string(), z.string().max(500)).optional(),
  })
  .refine((v) => v.decision === "approve" || !!v.comment, { path: ["comment"], message: "Give a reason for rejecting so they can fix it." });
export const TimesheetUnlockRequestSchema = z.object({ reason: z.string().trim().min(3, "Give a reason for unlocking.").max(500) });
export const TimesheetStatusResponseSchema = z.object({ id: z.string().nullable(), status: z.enum(TIMESHEET_STATUSES), message: z.string() });
export type TimesheetStatusResponse = z.infer<typeof TimesheetStatusResponseSchema>;

export const TimesheetTeamQuerySchema = z.object({ date: dateKey.optional(), scope: z.enum(["direct", "all"]).default("direct") });
export const TimesheetTeamRowSchema = z.object({
  person: TaskPersonSchema,
  sheetId: z.string().nullable(),
  status: z.enum([...TIMESHEET_STATUSES, "NOT_STARTED"]),
  logged: z.number().int(),
  device: z.number().int(),
  flag: z.enum(TIMESHEET_GAP_FLAGS),
  submittedAt: isoDateTime.nullable(),
  canApprove: z.boolean(),
});
export type TimesheetTeamRow = z.infer<typeof TimesheetTeamRowSchema>;
export const TimesheetTeamResponseSchema = z.object({
  range: z.object({ from: isoDate, to: isoDate, days: z.array(isoDate) }),
  rows: z.array(TimesheetTeamRowSchema),
  counts: z.object({ waiting: z.number().int(), approved: z.number().int(), notSubmitted: z.number().int(), logged: z.number().int(), device: z.number().int() }),
  canSeeAll: z.boolean(),
});
export type TimesheetTeamResponse = z.infer<typeof TimesheetTeamResponseSchema>;

// ─── Scheduled jobs (server-to-server, x-cron-secret) ──────────────────────

export const TaskJobRequestSchema = z.object({
  job: z.enum(TASK_JOBS),
  /** One company; default every company. */
  tenantId: id.optional(),
  /** Run as if it were this time (back-fill / testing). Default: now. */
  at: z.iso.datetime({ offset: true }).optional(),
  /** Run a job again even if it already ran for that day (re-sends pushes). */
  force: z.boolean().optional(),
});
export type TaskJobRequest = z.input<typeof TaskJobRequestSchema>;
export const TaskJobResponseSchema = z.object({
  job: z.enum(TASK_JOBS),
  at: isoDateTime,
  tenants: z.array(z.object({ tenantId: z.string(), ran: z.array(z.string()), skipped: z.array(z.object({ job: z.string(), reason: z.string() })), results: z.record(z.string(), z.unknown()) })),
});
export type TaskJobResponse = z.infer<typeof TaskJobResponseSchema>;
