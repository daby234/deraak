// التحقق من سلامة القاعدة بعد ترحيل add_team_management — عدّادات فقط بلا أسرار
import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
const users = await db.user.count();
const owners = await db.ownerAccount.count();
const reports = await db.threatReport.count();
const blackmail = await db.blackmailReport.count();
const invites = await db.teamInvite.count();
console.log(JSON.stringify({ users, owners, reports, blackmail, teamInvites: invites }));
await db.$disconnect();
