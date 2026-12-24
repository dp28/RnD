import { z } from "zod";
export const iso = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
export const today = () => iso(new Date());
const day = z.iso.date();
export const question = z
  .object({
    id: z.uuid(),
    label: z.string().trim().min(1).max(200),
    kind: z.enum(["Text", "Number", "Multiple choice", "Photo"]),
    options: z.array(z.string().trim().min(1).max(100)).max(30),
    start: day,
    interval: z.number().int().positive().max(3650),
    count: z.number().int().positive().nullable(),
    archived: z.boolean(),
  })
  .refine((q) => q.kind !== "Multiple choice" || new Set(q.options).size >= 2);
export type Question = z.infer<typeof question>;
export function due(q: Question, date: string) {
  const n = (Date.parse(date) - Date.parse(q.start)) / 86400000 / q.interval;
  return (
    !q.archived &&
    Number.isInteger(n) &&
    n >= 0 &&
    (q.count === null || n < q.count)
  );
}
export const imported = z.object({
  date: day,
  text: z.string().max(49000),
  updated: z.string().max(100),
});
export type Imported = z.infer<typeof imported>;
export const entry = imported.extend({
  location: z.string().max(250),
  answers: z.record(z.uuid(), z.string().max(5000)),
  photos: z
    .array(
      z.object({
        src: z
          .string()
          .max(48000)
          .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/),
        primary: z.boolean(),
        question: z.uuid().optional(),
      }),
    )
    .max(16),
});
export type Entry = z.infer<typeof entry>;
export const blank = (date: string): Entry => ({
  date,
  text: "",
  updated: "",
  location: "",
  answers: {},
  photos: [],
});
export const mutation = z.discriminatedUnion("type", [
  z.object({ type: z.literal("save"), entry }),
  z.object({
    type: z.literal("import"),
    rows: z.array(imported).min(1).max(5000),
  }),
  z.object({
    type: z.literal("settings"),
    questions: z.array(question).max(100),
    revision: z.string(),
  }),
]);
