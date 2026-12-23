import type {HeicConverterFunction} from '@libs/fileDownload/heicConverter/types';

const mockHeicTo = jest.fn<Promise<Blob>, []>();
const mockCanvasFallback = jest.fn<Promise<File>, [Blob, string, boolean?]>();

jest.mock('heic-to/csp', () => ({
    heicTo: () => mockHeicTo(),
    isHeic: () => Promise.resolve(true),
}));
jest.mock('@libs/fileDownload/FileUtils', () => ({
    ...jest.requireActual<Record<string, unknown>>('@libs/fileDownload/FileUtils'),
    canvasFallback: (blob: Blob, fileName: string, shouldReduceSize?: boolean) => mockCanvasFallback(blob, fileName, shouldReduceSize),
}));

// Jest resolves the native variant by default.
const convertHeicImage = jest.requireActual<{default: HeicConverterFunction}>('@libs/fileDownload/heicConverter/index.ts').default;

const heicFile = {uri: 'blob:photo', name: 'photo.heic', type: 'image/heic', size: 1024};
const convert = () =>
    new Promise((resolve, reject) => {
        convertHeicImage(heicFile, {onSuccess: resolve, onError: reject});
    });

describe('convertHeicImage (web)', () => {
    const originalFetch = global.fetch;
    const originalCreateObjectURL = URL.createObjectURL;

    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = jest.fn().mockResolvedValue({blob: () => Promise.resolve(new Blob(['heic'], {type: 'image/heic'}))});
        URL.createObjectURL = jest.fn(() => 'blob:converted');
        mockHeicTo.mockResolvedValue(new Blob(['jpeg'], {type: 'image/jpeg'}));
    });

    afterAll(() => {
        global.fetch = originalFetch;
        URL.createObjectURL = originalCreateObjectURL;
    });

    it('uses the photo decoded by the browser at full size, without heic-to', async () => {
        const jpeg = new File(['jpeg'], 'photo.jpg', {type: 'image/jpeg'});
        mockCanvasFallback.mockResolvedValueOnce(jpeg);

        await expect(convert()).resolves.toBe(jpeg);

        expect(mockCanvasFallback).toHaveBeenCalledWith(expect.anything(), 'photo.heic', false);
        expect(mockHeicTo).not.toHaveBeenCalled();
    });

    it('uses heic-to when the browser cannot decode the photo', async () => {
        mockCanvasFallback.mockRejectedValueOnce(new Error('The source image could not be decoded.'));

        await expect(convert()).resolves.toMatchObject({name: 'photo.jpg', uri: 'blob:converted'});

        expect(mockHeicTo).toHaveBeenCalledTimes(1);
        expect(mockCanvasFallback).toHaveBeenCalledTimes(1);
    });

    it('makes the photo smaller when both the full size and heic-to fail', async () => {
        const jpeg = new File(['jpeg'], 'photo.jpg', {type: 'image/jpeg'});
        mockCanvasFallback.mockRejectedValueOnce(new Error('Canvas conversion failed - returned null blob')).mockResolvedValueOnce(jpeg);
        mockHeicTo.mockRejectedValueOnce(new Error("Can't convert canvas to blob."));

        await expect(convert()).resolves.toBe(jpeg);

        expect(mockCanvasFallback).toHaveBeenLastCalledWith(expect.anything(), 'photo.heic', undefined);
    });
});
