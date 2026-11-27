// @ts-nocheck
// فحص إحصائي لإصدارات الهاشات في القاعدة — قراءة فقط، بلا أي قيم سرية تُطبع
import { Database } from "bun:sqlite";
const db = new Database("/home/z/my-project/db/custom.db", { readonly: true });

const q = (sql) => db.query(sql).get();

const brTotal = q(`SELECT COUNT(*) AS n FROM BlackmailReport`).n;
const brV2 = q(`SELECT COUNT(*) AS n FROM BlackmailReport WHERE accessHash LIKE 'v2:%'`).n;
const brLegacy = q(`SELECT COUNT(*) AS n FROM BlackmailReport WHERE accessHash IS NOT NULL AND accessHash != '' AND accessHash NOT LIKE 'v2:%'`).n;
const brNoHash = q(`SELECT COUNT(*) AS n FROM BlackmailReport WHERE accessHash IS NULL OR accessHash = ''`).n;
const brPin = q(`SELECT COUNT(*) AS n FROM BlackmailReport WHERE deletionPinHash IS NOT NULL AND deletionPinHash != ''`).n;
const brPinV2 = q(`SELECT COUNT(*) AS n FROM BlackmailReport WHERE deletionPinHash LIKE 'v2:%'`).n;

const evTotal = q(`SELECT COUNT(*) AS n FROM EvidenceFile`).n;
const evV2 = q(`SELECT COUNT(*) AS n FROM EvidenceFile WHERE vaultKeyHash LIKE 'v2:%'`).n;
const evLegacy = q(`SELECT COUNT(*) AS n FROM EvidenceFile WHERE vaultKeyHash IS NOT NULL AND vaultKeyHash NOT LIKE 'v2:%'`).n;

const trTotal = q(`SELECT COUNT(*) AS n FROM ThreatReport`).n;
const trPin = q(`SELECT COUNT(*) AS n FROM ThreatReport WHERE deletionPinHash IS NOT NULL AND deletionPinHash != ''`).n;
const trPinV2 = q(`SELECT COUNT(*) AS n FROM ThreatReport WHERE deletionPinHash LIKE 'v2:%'`).n;

const latest = db.query(`SELECT reference, createdAt, substr(accessHash,1,3) AS hashKind FROM BlackmailReport ORDER BY createdAt DESC LIMIT 5`).all();

console.log(JSON.stringify({
  blackmail: { total: brTotal, v2: brV2, legacy: brLegacy, noHash: brNoHash, withPin: brPin, pinV2: brPinV2 },
  evidence: { total: evTotal, v2: evV2, legacy: evLegacy },
  threat: { total: trTotal, withPin: trPin, pinV2: trPinV2 },
  latestReports: latest,
}, null, 2));
db.close();
