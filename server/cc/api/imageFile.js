/**
 * The Sharetribe SDK sends an upload as a form. A bare Buffer is turned into text there, which
 * damages the picture, so it has to be wrapped as a file.
 */
const EXTENSIONS = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

exports.imageFile = (bytes, contentType) => {
  const type = String(contentType || '').startsWith('image/') ? contentType : 'image/jpeg';
  return new File([bytes], `photo.${EXTENSIONS[type] || 'jpg'}`, { type });
};
