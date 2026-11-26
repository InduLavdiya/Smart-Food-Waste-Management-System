const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { HttpError } = require('../utils/httpError');

fs.mkdirSync(config.uploadDir, { recursive: true });
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + EXT[file.mimetype]), // never trust client filename
  }),
  limits: { fileSize: config.maxImageMb * 1024 * 1024, files: 3 },
  fileFilter: (_req, file, cb) => (EXT[file.mimetype] ? cb(null, true) : cb(new HttpError(422, 'Only JPEG, PNG or WebP images are allowed'))),
});

// Verify real file signature (magic bytes), not just the client-declared MIME type.
function sniff(file) {
  const b = Buffer.alloc(12); const fd = fs.openSync(file.path, 'r'); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  if (file.mimetype === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (file.mimetype === 'image/png') return b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (file.mimetype === 'image/webp') return b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';
  return false;
}
function removeFiles(files = []) { files.forEach((f) => fs.unlink(f.path, () => {})); }
function verifyImages(req, _res, next) {
  const files = req.files || [];
  if (files.some((f) => !sniff(f))) { removeFiles(files); return next(new HttpError(422, 'One of the files is not a valid image')); }
  next();
}
module.exports = { uploadImages: upload.array('images', 3), verifyImages, removeFiles };
