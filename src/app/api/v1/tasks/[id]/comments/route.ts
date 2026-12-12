import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { prisma } from "@/lib/db";
import { addComment } from "@/lib/services/tasks/tasks";
import { peopleByIds } from "@/lib/services/tasks/people";
import { attachmentUrl, call, iso, person } from "@/app/api/v1/tasks/_lib/api";
import { TaskCommentRequestSchema, type TaskComment } from "@/shared/tasks";

// POST /api/v1/tasks/:id/comments {body, mentions?, attachmentIds?, clientAt?}
// An update on the task. Upload files first (POST …/attachments) and pass
// their ids to show them under this update. 201.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskCommentRequestSchema);
  const c = await call(() => addComment(ctx, params.id, body.body, { mentions: body.mentions, attachmentIds: body.attachmentIds, clientAt: body.clientAt ?? null }));
  const [people, files] = await Promise.all([
    peopleByIds(ctx.tenant.id, [c.authorEmployeeId]),
    prisma.taskAttachment.findMany({ where: { commentId: c.id, tenantId: ctx.tenant.id }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, purpose: true } }),
  ]);
  const comment: TaskComment = {
    id: c.id,
    kind: c.kind,
    body: c.body,
    author: person(people.get(c.authorEmployeeId)),
    mentionedIds: c.mentionedEmployeeIds,
    createdAt: c.createdAt.toISOString(),
    clientAt: iso(c.clientAt),
    attachments: files.map((a) => ({ ...a, url: attachmentUrl(params.id, a.id) })),
  };
  return ok({ comment, message: "Update posted." }, undefined, { status: 201 });
});
