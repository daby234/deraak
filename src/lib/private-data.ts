import { Prisma, PrismaClient } from "@prisma/client";
import { encryptPrivateField, decryptPrivateField } from "./blackmail/field-crypto";

/** All live application paths use this client, including interactive transactions.
 * Indexes, references and access hashes remain searchable; free text is encrypted.
 * Raw Prisma clients/SQL are reserved for explicit offline maintenance and tests.
 */
import fieldList from "./private-fields.json";
export const PRIVATE_FIELDS: Record<string, readonly string[]> = fieldList;

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => Boolean(v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !ArrayBuffer.isView(v));
const relations = new Map(Prisma.dmmf.datamodel.models.map((model) => [model.name,
  new Map(model.fields.filter((field) => field.kind === "object").map((field) => [field.name, field.type])),
]));

function writeData(model: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => writeData(model, item));
  if (!isRow(value)) return value;
  const data = { ...value };
  for (const field of PRIVATE_FIELDS[model] ?? []) {
    if (typeof data[field] === "string") data[field] = encryptPrivateField(data[field] as string, `${model}.${field}`);
    else if (isRow(data[field]) && typeof (data[field] as Row).set === "string") {
      data[field] = { ...(data[field] as Row), set: encryptPrivateField((data[field] as Row).set as string, `${model}.${field}`) };
    }
  }
  for (const [field, related] of relations.get(model) ?? []) {
    if (!isRow(data[field])) continue;
    const nested = { ...(data[field] as Row) };
    for (const operation of ["create", "update", "upsert", "createMany", "updateMany", "connectOrCreate"]) {
      if (!(operation in nested)) continue;
      const map = (v: unknown): unknown => {
        if (!isRow(v)) return v;
        if (operation === "create") return writeData(related, v);
        if (operation === "update" && !("data" in v)) return writeData(related, v);
        return writeArgs(related, v);
      };
      nested[operation] = Array.isArray(nested[operation]) ? (nested[operation] as unknown[]).map(map) : map(nested[operation]);
    }
    data[field] = nested;
  }
  return data;
}

function writeArgs(model: string, value: Row): Row {
  const args = { ...value };
  for (const field of ["data", "create", "update"]) {
    if (field in args) args[field] = writeData(model, args[field]);
  }
  return args;
}

function readResult(model: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => readResult(model, item));
  if (!isRow(value)) return value;
  const row = { ...value };
  for (const field of PRIVATE_FIELDS[model] ?? []) {
    if (typeof row[field] === "string") row[field] = decryptPrivateField(row[field] as string, `${model}.${field}`);
  }
  for (const [field, related] of relations.get(model) ?? []) {
    if (field in row) row[field] = readResult(related, row[field]);
  }
  return row;
}

export function protectPrivateData(client: PrismaClient) {
  return client.$extends({
    name: "deraak-private-fields-v1",
    query: {
      $allModels: {
        async $allOperations({ model, args, query }) {
          const result = await query(writeArgs(model, args as Row) as typeof args);
          return readResult(model, result);
        },
      },
    },
  });
}
