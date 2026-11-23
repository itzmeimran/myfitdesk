import assert from "node:assert/strict";

const { isWhatsAppStopRequest, parseWhatsAppWebhookPayload } = await import(
  "@/features/whatsapp/server/webhook"
);

for (const command of ["STOP", " stop ", "StopAll", "unsubscribe", "CANCEL", "end", "QUIT", "ＳＴＯＰ"]) {
  assert.equal(isWhatsAppStopRequest(command), true, command);
}
for (const text of [null, "", "please stop", "don't stop", "stopping", "START"]) {
  assert.equal(isWhatsAppStopRequest(text), false, String(text));
}

const { inbound } = parseWhatsAppWebhookPayload({
  entry: [{ changes: [{ value: {
    metadata: { phone_number_id: "phone-1" },
    messages: [{
      id: "wamid.stop",
      from: "919999999999",
      timestamp: "1694512345",
      type: "text",
      text: { body: " STOP " },
      context: { id: "wamid.original" },
    }],
  } }] }],
});
assert.equal(inbound.length, 1);
assert.equal(inbound[0].textBody, " STOP ");
assert.equal(inbound[0].contextMessageId, "wamid.original");

console.log("WhatsApp STOP parser tests passed");

