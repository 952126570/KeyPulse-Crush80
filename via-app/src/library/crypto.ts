// The file contains a fixed version header, random salt, nonce, then authenticated ciphertext.
const header = 'KeyPulse-Library-1.';
const utf8 = new TextEncoder();
export const maxFile = 6 * 1024 * 1024;
const maxPlain = 4 * 1024 * 1024;
function encode(data: Uint8Array) {
  let text = '';
  for (let i = 0; i < data.length; i += 8192)
    text += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(text);
}
async function derive(password: string, salt: Uint8Array) {
  if (!globalThis.crypto?.subtle)
    throw Error('系统加密组件不可用，请更新 WebView2');
  if (password.length < 8 || password.length > 128 || !password.trim())
    throw Error('请使用 8–128 个字符的密码');
  const secret = await crypto.subtle.importKey(
    'raw',
    utf8.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000},
    secret,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function encryptLibrary(text: string, password: string) {
  const plain = utf8.encode(text);
  if (plain.length > maxPlain) throw Error('资料超过 4 MB，请分组导出');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const cipher = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv, additionalData: utf8.encode(header)},
    key,
    plain,
  );
  const bytes = new Uint8Array(28 + cipher.byteLength);
  bytes.set(salt);
  bytes.set(iv, 16);
  bytes.set(new Uint8Array(cipher), 28);
  return header + encode(bytes);
}
export async function decryptLibrary(file: string, password: string) {
  if (!file.startsWith(header) || file.length > maxFile)
    throw Error('请选择支持的 KeyPulse 资料包');
  let bytes: Uint8Array;
  try {
    const encoded = file.slice(header.length);
    bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    if (
      bytes.length <= 44 ||
      bytes.length > maxPlain + 44 ||
      encode(bytes) !== encoded
    )
      throw Error();
  } catch {
    throw Error('资料包格式损坏');
  }
  const key = await derive(password, bytes.slice(0, 16));
  try {
    const result = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.slice(16, 28),
        additionalData: utf8.encode(header),
      },
      key,
      bytes.subarray(28),
    );
    return new TextDecoder('utf-8', {fatal: true}).decode(result);
  } catch {
    throw Error('密码不正确或资料包已损坏');
  }
}
