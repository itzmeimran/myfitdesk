import assert from "node:assert/strict";
import { memberCsv } from "../src/features/settings/member-csv.ts";

const member = { member_code: "M001", first_name: 'Asha, "A"', last_name: null, gender: null, phone_e164: "+919876543210", email: null, status: "active", joined_on: "2026-10-16" };
for (const phone of ["+919876543210", "09876543210", "+441234567890", "1234567890123456"]) {
  const csv = memberCsv([{ ...member, phone_e164: phone }]);
  assert.ok(csv.includes(`"=""${phone}"""`), `Phone must remain text with every digit: ${phone}`);
  assert.ok(csv.includes('"Asha, ""A"""'), "CSV commas and quotes must remain escaped");
}
assert.ok(memberCsv([{ ...member, phone_e164: null }]).includes('"M001","Asha, ""A""","","","","active","2026-10-16"'));
assert.equal(memberCsv([]), '"Member ID","Name","Gender","Phone","Email","Status","Joined"\n');
assert.ok(!memberCsv([{ ...member, phone_e164: '+91"&1+1&"' }]).includes('"=""'), "Only numeric phone literals may enter the text formula");
console.log("Member CSV: country codes, leading zeros, long numbers, missing phones and escaping passed.");
