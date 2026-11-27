import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const reports = await db.blackmailReport.deleteMany({});
const assists = await db.assistanceRequest.deleteMany({});
const evidence = await db.evidenceFile.deleteMany({});
console.log(`cleaned: ${reports.count} reports, ${assists.count} assistance, ${evidence.count} evidence`);
const kept = {
  threatReports: await db.threatReport.count(),
  checkLogs: await db.checkLog.count(),
  verified: await db.verifiedAccount.count(),
};
console.log("existing data intact:", JSON.stringify(kept));
await db.$disconnect();
