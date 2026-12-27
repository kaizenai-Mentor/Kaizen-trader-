// Decode text exports selected on mobile or desktop. Do not interpret or log
// their content here: statements can contain private account information.
function decodeBrokerReport(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('empty report');
  let encoding = 'utf-8';
  let offset = 0;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    encoding = 'utf-16le'; offset = 2;
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    encoding = 'utf-16be'; offset = 2;
  } else if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    offset = 3;
  } else {
    // Common BOM-less ASCII-heavy UTF-16 exports have null bytes in one lane.
    const n = Math.min(buffer.length - buffer.length % 2, 256);
    let evenZeros = 0, oddZeros = 0;
    for (let i = 0; i < n; i += 2) { if (!buffer[i]) evenZeros++; if (!buffer[i + 1]) oddZeros++; }
    if (n >= 8 && oddZeros > n / 4 && evenZeros < n / 16) encoding = 'utf-16le';
    else if (n >= 8 && evenZeros > n / 4 && oddZeros < n / 16) encoding = 'utf-16be';
  }
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(buffer.subarray(offset));
  } catch (_) {
    throw new Error('unsupported report encoding');
  }
  // Binary files and unknown encodings should not be silently interpreted.
  if (!text.trim() || text.includes('\0')) throw new Error('invalid report text');
  return text;
}

module.exports = { decodeBrokerReport };
