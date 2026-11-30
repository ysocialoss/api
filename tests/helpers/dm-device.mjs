import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";

/** A test DM device that signs registrations, access headers and messages like the web client. */
export function makeDevice(userId) {
  const signing = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const encryption = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const id = randomUUID();
  const exportKey = ({ publicKey }) => publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const encryptionKey = exportKey(encryption);
  const signingKey = exportKey(signing);
  const signature = (fields) => sign("sha256", Buffer.from(JSON.stringify(fields)), {
    key: signing.privateKey, dsaEncoding: "ieee-p1363",
  }).toString("base64");
  return {
    id,
    registration: {
      id, encryptionKey, signingKey, label: "Test browser",
      proof: signature(["ysocial.dm.device", 1, userId, id, encryptionKey, signingKey]),
    },
    approval(target, userId) {
      return {
        actorId: id,
        signature: signature(["ysocial.dm.approve", 1, id, userId, target.id, target.registration.encryptionKey, target.registration.signingKey]),
      };
    },
    revocation(target, userId) {
      return signature(["ysocial.dm.revoke", 1, id, userId, target.id]);
    },
    access(method, path, binding = "") {
      const timestamp = String(Date.now());
      return {
        "x-dm-time": timestamp,
        "x-dm-signature": signature(["ysocial.dm.access", 1, userId, id, method, path, binding, timestamp]),
      };
    },
    message(conversationId, recipients, messageId = randomUUID()) {
      const iv = randomBytes(12).toString("base64");
      const ciphertext = randomBytes(32).toString("base64");
      return {
        id: messageId, senderDeviceId: id, version: 1, iv, ciphertext,
        signature: signature(["ysocial.dm.message", 1, conversationId, messageId, userId, id, iv, ciphertext]),
        envelopes: Object.fromEntries(recipients.map((device) => [device.id, randomBytes(256).toString("base64")])),
      };
    },
  };
}
