import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const del = await db.threatReport.deleteMany({
  where: { description: { contains: "لاختبار بطاقة التحذير" } },
});
console.log("deleted test reports:", del.count);
const left = await db.threatReport.count();
console.log("remaining reports:", left);
await db.$disconnect();
