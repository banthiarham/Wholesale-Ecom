import { BadRequestException } from '@nestjs/common';

/** Raster image types only. SVG is deliberately excluded: it can carry script and is served from our own origin. */
export const IMAGE_MIME_RE = /^image\/(jpe?g|png|webp|gif|avif)$/i;
export const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif)$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Multer `limits` + `fileFilter` for admin image uploads: 5 MB max, JPG/PNG/WebP/GIF/AVIF only (type AND extension). */
export const imageUploadOptions = {
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter: (_req: any, file: any, cb: (err: Error | null, accept: boolean) => void) => {
    if (IMAGE_MIME_RE.test(file.mimetype) && IMAGE_EXT_RE.test(file.originalname || '')) cb(null, true);
    else cb(new BadRequestException('Only JPG, PNG, WebP, GIF or AVIF images up to 5 MB are allowed'), false);
  },
};
