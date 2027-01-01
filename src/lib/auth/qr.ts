import QRCode from 'qrcode';
import { setupLink } from './totp';

/** The QR code an authenticator app scans, as an SVG. */
export const qrOf = (secret: string, email: string) => QRCode.toString(setupLink(secret, email), { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
