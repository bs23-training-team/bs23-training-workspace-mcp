import { BadRequestException } from '@nestjs/common';
import { checkPhotoDataUrl, MAX_PHOTO_BYTES } from '../../../../src/modules/directory/photo-data-url.js';

const png = (bytes: number) => 'data:image/png;base64,' + Buffer.alloc(bytes, 1).toString('base64');

describe('checkPhotoDataUrl', () => {
  it('accepts a small JPG, PNG or WebP data URL', () => {
    expect(() => checkPhotoDataUrl(png(10))).not.toThrow();
    expect(() => checkPhotoDataUrl('data:image/jpeg;base64,QUJD')).not.toThrow();
    expect(() => checkPhotoDataUrl('data:image/webp;base64,QUJD')).not.toThrow();
    expect(() => checkPhotoDataUrl(png(MAX_PHOTO_BYTES))).not.toThrow();
  });

  it('refuses a picture over the limit', () => {
    expect(() => checkPhotoDataUrl(png(MAX_PHOTO_BYTES + 1))).toThrow(BadRequestException);
  });

  it('refuses anything that is not a JPG, PNG or WebP data URL', () => {
    for (const bad of ['', 'https://x.com/a.png', 'data:image/svg+xml;base64,QUJD', 'data:image/png;base64,', 'data:text/html;base64,QUJD', 'data:image/png;base64,QU JD']) {
      expect(() => checkPhotoDataUrl(bad)).toThrow(BadRequestException);
    }
  });
});
