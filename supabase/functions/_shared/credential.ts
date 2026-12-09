// Safaricom's SecurityCredential: the initiator password encrypted with Safaricom's public certificate (RSA, PKCS#1 v1.5), base64.
// Easiest and safest: compute it once on your own machine and store only the result as PAYOUT_SECURITY_CREDENTIAL:
//   printf '%s' 'INITIATOR_PASSWORD' | openssl pkeyutl -encrypt -pubin -inkey <(openssl x509 -in SandboxCertificate.cer -pubkey -noout) -pkeyopt rsa_padding_mode:pkcs1 | base64 -w0
// The function below does the same on the server when you prefer to store the password and certificate instead.
export async function buildSecurityCredential(initiatorPassword: string, certificatePem: string): Promise<string> {
  const { X509Certificate, publicEncrypt, constants } = await import("node:crypto");
  const key = new X509Certificate(certificatePem).publicKey;
  return publicEncrypt({ key, padding: constants.RSA_PKCS1_PADDING }, new TextEncoder().encode(initiatorPassword)).toString("base64");
}
