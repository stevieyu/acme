import { readFileSync } from "node:fs";
import { createPrivateKey, sign } from "node:crypto";

interface GoogleServiceAccountKeyFile {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Base64url-encode a Buffer (no padding, URL-safe chars).
 */
function base64url(buffer: Buffer) {
  return buffer
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/**
 * Build credentials from a Google service account key file.
 *
 * Mimics `Google\ApiCore\CredentialsWrapper::build()` in PHP.
 * The returned callback signs a JWT locally with the private key —
 * no network call is ever made.
 */
function getAuthorizationHeaderCallback(keyData: GoogleServiceAccountKeyFile, audience: string): () => Promise<Record<string, string[]>> {

  const clientEmail = keyData.client_email;
  const privateKeyPem = keyData.private_key;


  return async function getHeaders() {
    const now = Math.floor(Date.now() / 1000);

    const header = { alg: "RS256", typ: "JWT" };
    const payload = {
      iss: clientEmail,
      sub: clientEmail,
      aud: audience,
      iat: now,
      exp: now + 3600,
    };

    const headerB64 = base64url(Buffer.from(JSON.stringify(header)));
    const payloadB64 = base64url(Buffer.from(JSON.stringify(payload)));
    const signingInput = `${headerB64}.${payloadB64}`;

    const key = createPrivateKey(privateKeyPem);
    const sig = sign("RSA-SHA256", Buffer.from(signingInput), key);
    const sigB64 = base64url(sig);

    const jwt = `${signingInput}.${sigB64}`;

    return {
      authorization: [`Bearer ${jwt}`],
      "x-goog-api-client": ["cred-type/jwt"],
    };
  };
}


/**
 * 
 * @param keyFile json path or content
 * @returns 
 */
export async function googleServiceAccountToEab(keyFile: string | GoogleServiceAccountKeyFile): Promise<{ kid: string; hmacKey: string }> {

  const keyData =
    typeof keyFile === "string"
      ? JSON.parse(readFileSync(keyFile, "utf-8"))
      : keyFile;

  const projectId = keyData.project_id;
  const audience = "https://publicca.googleapis.com/";

  const headerFn = getAuthorizationHeaderCallback(keyData, audience);

  // Request external account keys (valid for 7 days)
  const endpoint = `${audience}v1/projects/${projectId}/locations/global/externalAccountKeys`;
  const rawHeaders = await headerFn();

  const headers = Object.fromEntries(
    Object.entries(rawHeaders).map(([key, values]) => [key, values[0]]),
  );

  const response = await fetch(endpoint, { method: "POST", headers });
  const responseData = await response.json();

  if (!responseData.keyId || !responseData.b64MacKey) {
    throw new Error("Invalid response from Google EAB API");
  }
  return {
    kid: responseData.keyId,
    hmacKey: responseData.b64MacKey,
  }
}