import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import { attachmentErrorResponse, attachmentsGate } from '@/lib/core/attachments/http';
import { ATTACHMENT_MAX_REQUEST_BYTES } from '@/lib/core/attachments/limits';
import { AttachmentError, createAttachment, listAttachments } from '@/lib/core/attachments/service';

const ID = /^[A-Za-z0-9_.:~-]{1,64}$/;

/** Upload one photo or document (multipart/form-data, part "file"). Stays unsent until a turn names it. */
export async function POST(request: Request) {
  return withCoreRouteLog('core.attachments.upload', request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) return owner;
    const storage = attachmentsGate();
    if (storage instanceof Response) return storage;

    const declared = Number(request.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > ATTACHMENT_MAX_REQUEST_BYTES) {
      return jsonErrorResponse('VALIDATION_ERROR', 'The file is larger than 4 MB.', 413);
    }
    if (!(request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
      return jsonErrorResponse('VALIDATION_ERROR', 'Send the file as multipart/form-data.', 400);
    }
    let file: FormDataEntryValue | null;
    try {
      file = (await request.formData()).get('file');
    } catch {
      return jsonErrorResponse('VALIDATION_ERROR', 'The upload could not be read.', 400);
    }
    if (!file || typeof file === 'string') {
      return jsonErrorResponse('VALIDATION_ERROR', 'A part named file is required.', 400);
    }
    try {
      const db = await getDb();
      const created = await createAttachment(db, storage, owner, {
        bytes: new Uint8Array(await file.arrayBuffer()),
        fileName: file.name,
      });
      return Response.json(created, { status: 201 });
    } catch (error) {
      if (error instanceof AttachmentError) return attachmentErrorResponse(error);
      return coreErrorResponse(error);
    }
  });
}

/** The signed-in actor's attachments for one request, or the unsent ones when requestId is omitted. */
export async function GET(request: Request) {
  return withCoreRouteLog('core.attachments.list', request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) return owner;
    const storage = attachmentsGate();
    if (storage instanceof Response) return storage;
    const requestId = new URL(request.url).searchParams.get('requestId');
    if (requestId !== null && !ID.test(requestId)) {
      return jsonErrorResponse('VALIDATION_ERROR', 'requestId is not valid.', 400);
    }
    try {
      const db = await getDb();
      return Response.json({ items: await listAttachments(db, owner, requestId) });
    } catch (error) {
      return coreErrorResponse(error);
    }
  });
}
