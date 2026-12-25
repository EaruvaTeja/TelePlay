import { describe, expect, it } from 'vitest';
import {
    RemuxError, buildRemuxUrl, isFileLevelRemuxFailure, parseRemuxHeaders, remuxErrorFromStatus,
} from '../remuxPlayback';

describe('buildRemuxUrl', () => {
    it('adds /remux to the stream path, keeps the token, sets track and start, drops audio=', () => {
        const url = buildRemuxUrl('/api/stream/12?t=abc.def-1&audio=2', 3, 61.5);
        expect(url).toBe('/api/stream/12/remux?t=abc.def-1&track=3&start=61.500');
    });

    it('handles a stream URL that has no query string yet', () => {
        expect(buildRemuxUrl('/api/stream/7', 0, 0)).toBe('/api/stream/7/remux?track=0&start=0.000');
    });

    it('keeps the origin of an absolute API URL', () => {
        const url = buildRemuxUrl('https://api.example.com/api/stream/9?t=x', 1, 2.25);
        expect(url).toBe('https://api.example.com/api/stream/9/remux?t=x&track=1&start=2.250');
    });

    it('resolves a relative stream URL against the given origin, staying relative', () => {
        const url = buildRemuxUrl('/api/stream/9?t=x', 1, 0, 'https://app.example.com');
        expect(url).toBe('/api/stream/9/remux?t=x&track=1&start=0.000');
    });
});

describe('parseRemuxHeaders', () => {
    it('builds the MSE mime type and the offset', () => {
        expect(parseRemuxHeaders('avc1.64001f,mp4a.40.2', '2.000')).toEqual({
            mime: 'video/mp4; codecs="avc1.64001f,mp4a.40.2"',
            offset: 2,
        });
    });

    it('accepts a negative start offset (first kept packet before the seek point)', () => {
        expect(parseRemuxHeaders('avc1.64001f,mp4a.40.2', '-0.021').offset).toBeCloseTo(-0.021);
    });

    it('rejects a missing codecs or start header', () => {
        expect(() => parseRemuxHeaders(null, '0')).toThrow(RemuxError);
        expect(() => parseRemuxHeaders('avc1.64001f', '0')).toThrow(RemuxError);
        expect(() => parseRemuxHeaders('avc1.64001f,mp4a.40.2', null)).toThrow(RemuxError);
        expect(() => parseRemuxHeaders('avc1.64001f,mp4a.40.2', 'soon')).toThrow(RemuxError);
    });
});

describe('error mapping', () => {
    it('maps the server codes', () => {
        expect(remuxErrorFromStatus(503, 'REMUX_BUSY').code).toBe('REMUX_BUSY');
        expect(remuxErrorFromStatus(422, 'REMUX_UNSUPPORTED').code).toBe('REMUX_UNSUPPORTED');
        expect(remuxErrorFromStatus(503, 'REMUX_UNAVAILABLE').code).toBe('REMUX_UNAVAILABLE');
        expect(remuxErrorFromStatus(500, undefined).code).toBe('HTTP');
    });

    it('only file-level failures hide alternate tracks', () => {
        expect(isFileLevelRemuxFailure(remuxErrorFromStatus(422, undefined))).toBe(true);
        expect(isFileLevelRemuxFailure(remuxErrorFromStatus(503, 'REMUX_BUSY'))).toBe(false);
        expect(isFileLevelRemuxFailure(new RemuxError('NETWORK'))).toBe(false);
    });
});
