import { PdfExtractorUtil, PAN_NOT_FOUND, UNREADABLE } from './pdf-extractor.util';

// ---------------------------------------------------------------------------
// Mock pdfjs-dist legacy build
// ---------------------------------------------------------------------------
// We mock the entire module so no real PDF parsing happens in unit tests.
// Each test controls what getDocument().promise resolves to by configuring
// `mockGetDocument` and `mockGetPage` below.
// ---------------------------------------------------------------------------

const mockGetTextContent = jest.fn();
const mockPageCleanup = jest.fn();
const mockGetPage = jest.fn();
const mockGetMetadata = jest.fn();
const mockDestroy = jest.fn();
const mockGetDocument = jest.fn();

jest.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: (...args: unknown[]) => mockGetDocument(...args),
}));

// Helper: build a mock pdf document with N pages, each returning the given text items.
// `pageTexts` is an array of strings — one per page.
function buildMockPdfDoc(pageTexts: string[]) {
  mockGetPage.mockImplementation((pageNum: number) => {
    const text = pageTexts[pageNum - 1] ?? '';
    // Simulate text items with a fixed Y coordinate so they join without newlines.
    const items = text
      ? [{ str: text, transform: [1, 0, 0, 1, 0, 100] }]
      : [];
    mockGetTextContent.mockResolvedValueOnce({ items });
    return Promise.resolve({
      getTextContent: mockGetTextContent,
      cleanup: mockPageCleanup,
    });
  });

  const doc = {
    numPages: pageTexts.length,
    getPage: mockGetPage,
    getMetadata: mockGetMetadata,
    destroy: mockDestroy,
  };

  mockGetDocument.mockReturnValue({ promise: Promise.resolve(doc) });
  return doc;
}

// ---------------------------------------------------------------------------
// Mock fs
// ---------------------------------------------------------------------------
import * as fs from 'fs';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  promises: {
    readFile: jest.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('PdfExtractorUtil', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('extractPan', () => {
    it('should extract a valid PAN from PDF text', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      buildMockPdfDoc(['This document belongs to PAN: ABCDE1234F. Please verify.']);

      const result = await PdfExtractorUtil.extractPan('/tmp/test.pdf', 'test.pdf');

      expect(result.panNumber).toBe('ABCDE1234F');
      expect(result.filename).toBe('test.pdf');
    });

    it('should return first PAN when multiple PANs are found', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      buildMockPdfDoc(['PAN1: ABCDE1234F and PAN2: XYZAB9876C are listed here.']);

      const result = await PdfExtractorUtil.extractPan('/tmp/test.pdf', 'test.pdf');

      expect(result.panNumber).toBe('ABCDE1234F');
    });

    it('should return NO_PAN_FOUND when no PAN exists in text', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      buildMockPdfDoc(['This document has no PAN number. Just some random text 12345.']);

      const result = await PdfExtractorUtil.extractPan('/tmp/test.pdf', 'test.pdf');

      expect(result.panNumber).toBe(PAN_NOT_FOUND);
    });

    it('should return UNREADABLE when PDF text is empty', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      buildMockPdfDoc(['']); // one page, no text items

      const result = await PdfExtractorUtil.extractPan('/tmp/test.pdf', 'scanned.pdf');

      expect(result.panNumber).toBe(UNREADABLE);
    });

    it('should return UNREADABLE when pdfjs-dist getDocument throws an error', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      mockGetDocument.mockReturnValue({
        promise: Promise.reject(new Error('bad XRef entry')),
      });

      const result = await PdfExtractorUtil.extractPan('/tmp/corrupt.pdf', 'corrupt.pdf');

      expect(result.panNumber).toBe(UNREADABLE);
      expect(result.filename).toBe('corrupt.pdf');
    });

    it('should return UNREADABLE when file read fails', async () => {
      (fs.promises.readFile as jest.Mock).mockRejectedValue(
        new Error('ENOENT: file not found'),
      );

      const result = await PdfExtractorUtil.extractPan('/tmp/missing.pdf', 'missing.pdf');

      expect(result.panNumber).toBe(UNREADABLE);
    });

    it('should handle PAN embedded in dense text without spaces', async () => {
      const mockBuffer = Buffer.from('mock pdf content');
      (fs.promises.readFile as jest.Mock).mockResolvedValue(mockBuffer);
      buildMockPdfDoc(['Name:JohnDoe PAN:BQRPS4321K Date:2024']);

      const result = await PdfExtractorUtil.extractPan('/tmp/dense.pdf', 'dense.pdf');

      expect(result.panNumber).toBe('BQRPS4321K');
    });
  });

  describe('isValidPan', () => {
    it('should return true for valid PAN formats', () => {
      expect(PdfExtractorUtil.isValidPan('ABCDE1234F')).toBe(true);
      expect(PdfExtractorUtil.isValidPan('BNZAA2318J')).toBe(true);
      expect(PdfExtractorUtil.isValidPan('ZZZZZ9999Z')).toBe(true);
    });

    it('should return false for invalid PAN formats', () => {
      expect(PdfExtractorUtil.isValidPan('ABCDE1234')).toBe(false);   // too short
      expect(PdfExtractorUtil.isValidPan('abcde1234f')).toBe(false);  // lowercase
      expect(PdfExtractorUtil.isValidPan('12345ABCDE')).toBe(false);  // wrong order
      expect(PdfExtractorUtil.isValidPan('ABCDEABCDF')).toBe(false);  // no digits
      expect(PdfExtractorUtil.isValidPan('')).toBe(false);            // empty
      expect(PdfExtractorUtil.isValidPan('ABCDE12345')).toBe(false);  // last char is digit
    });
  });
});
