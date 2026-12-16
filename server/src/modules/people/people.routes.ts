import { type FastifyPluginAsync } from "fastify";
import { requirePermission } from "../auth/auth.hooks.js";
import {
  archivePerson,
  createPerson,
  findDuplicatePeople,
  getPerson,
  getPersonAudit,
  getPersonDetail,
  listPeople,
  listPeoplePage,
  restorePerson,
  updatePerson,
} from "./people.repository.js";
import {
  personDuplicatesQuerySchema,
  personFiltersSchema,
  personPageQuerySchema,
  personPayloadSchema,
} from "./people.schema.js";
import { parseId } from "../../shared/utils/parse-id.js";
import { personTimeline } from "../tasks/tasks.repository.js";

export const peopleRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    "/",
    { preHandler: requirePermission("people.read") },
    async (request) =>
      listPeople(
        personFiltersSchema.parse(request.query),
        request.user?.id,
        request.privacy,
      ),
  );
  // صفحة واحدة مع العدد الكلي لجدول الأشخاص. القائمة الكاملة أعلاه باقية
  // لقوائم الاختيار (مالك العرض، عميل الطلب، تصفية المستمسكات).
  app.get(
    "/paged",
    { preHandler: requirePermission("people.read") },
    async (request) =>
      listPeoplePage(
        personPageQuerySchema.parse(request.query),
        request.user?.id,
        request.privacy,
      ),
  );
  // زبائن لهم أحد هذه الهواتف أو رقم الهوية نفسه، قبل الحفظ: تنبيه لا دمج.
  // A hidden phone or ID is not compared: a match would confirm whose it is.
  app.get(
    "/duplicates",
    { preHandler: requirePermission("people.read") },
    async (request) => {
      const query = personDuplicatesQuerySchema.parse(request.query);
      const hidden = (fieldId: string) => request.privacy!.isHidden(fieldId);
      return findDuplicatePeople({
        phones: hidden("people.phones")
          ? []
          : [query.phone, query.phone_secondary].filter(
              (value): value is string => Boolean(value),
            ),
        national_id: hidden("people.identity") ? undefined : query.national_id,
        exclude_id: query.exclude_id,
      });
    },
  );
  app.get(
    "/:id/audit",
    {
      preHandler: [
        requirePermission("people.read"),
        requirePermission("audit.read"),
      ],
    },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      return getPersonAudit(id);
    },
  );
  app.get(
    "/:id",
    { preHandler: requirePermission("people.read") },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      const row = await getPersonDetail(id);
      return row ?? reply.code(404).send({ message: "الشخص غير موجود." });
    },
  );
  // ما جرى مع الزبون وما هو مستحق: متابعات العروض والإيجارات المرتبطة به
  // وأنشطته، بقدر ما تسمح صلاحيات المستخدم.
  app.get(
    "/:id/timeline",
    { preHandler: requirePermission("people.read") },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      if (!(await getPerson(id)))
        return reply.code(404).send({ message: "الشخص غير موجود." });
      return personTimeline(id, request.user!);
    },
  );
  app.post(
    "/",
    { preHandler: requirePermission("people.create") },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await createPerson(
            personPayloadSchema.parse(request.body),
            request.user?.id,
          ),
        ),
  );
  app.put(
    "/:id",
    { preHandler: requirePermission("people.update") },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      const row = await updatePerson(
        id,
        personPayloadSchema.parse(request.body),
        request.user?.id,
      );
      return row ?? reply.code(404).send({ message: "الشخص غير موجود." });
    },
  );
  app.patch(
    "/:id/archive",
    { preHandler: requirePermission("people.update") },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      const row = await archivePerson(id, request.user?.id);
      return row ?? reply.code(404).send({ message: "الشخص غير موجود." });
    },
  );
  app.patch(
    "/:id/restore",
    { preHandler: requirePermission("people.update") },
    async (request, reply) => {
      const id = parseId((request.params as { id: string }).id);
      if (!id)
        return reply.code(400).send({ message: "معرّف الشخص غير صحيح." });
      const row = await restorePerson(id, request.user?.id);
      return row ?? reply.code(404).send({ message: "الشخص غير موجود." });
    },
  );
};
