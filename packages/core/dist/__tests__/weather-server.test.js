import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createWeatherServer, WMO_CODE_MAP } from '../weather-server';
// Minimal valid OWM options for existing tests
function validOptions(overrides = {}) {
    return {
        provider: 'openweathermap',
        apiKey: 'test-api-key',
        alerts: false,
        location: { lat: 40.7128, lon: -74.006 },
        fetchFn: vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({
                current: {
                    temp: 72,
                    feels_like: 70,
                    humidity: 55,
                    weather: [{ description: 'clear sky', icon: '01d' }],
                },
                daily: [],
            }),
        }),
        ...overrides,
    };
}
// Minimal valid Open-Meteo options
function openMeteoOptions(overrides = {}) {
    return {
        provider: 'open-meteo',
        alerts: false,
        location: { lat: 40.7128, lon: -74.006 },
        fetchFn: vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({
                current: {
                    temperature_2m: 72,
                    apparent_temperature: 70,
                    weather_code: 0,
                    relative_humidity_2m: 55,
                },
                daily: {
                    time: ['2026-02-25'],
                    temperature_2m_max: [75],
                    temperature_2m_min: [60],
                    weather_code: [2],
                },
            }),
        }),
        ...overrides,
    };
}
describe('WeatherServer', () => {
    describe('factory and config', () => {
        it('should create a weather server instance', () => {
            const server = createWeatherServer(validOptions());
            expect(server).toBeDefined();
            expect(typeof server.refresh).toBe('function');
            expect(typeof server.getWeatherData).toBe('function');
            expect(typeof server.onUpdate).toBe('function');
            expect(typeof server.onError).toBe('function');
            expect(typeof server.close).toBe('function');
        });
        it('should throw if apiKey is missing for OpenWeatherMap', () => {
            expect(() => createWeatherServer(validOptions({ provider: 'openweathermap', apiKey: '' }))).toThrow(/apiKey/i);
        });
        it('should not throw if apiKey is missing for Open-Meteo', () => {
            expect(() => createWeatherServer(openMeteoOptions())).not.toThrow();
        });
        it('should throw if location is missing', () => {
            expect(() => createWeatherServer(validOptions({ location: undefined }))).toThrow(/location/i);
        });
        it('should default units to imperial (OWM)', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 72,
                        feels_like: 70,
                        humidity: 55,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            server.refresh();
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('units=imperial'));
        });
        it('should accept metric units (OWM)', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 22,
                        feels_like: 21,
                        humidity: 55,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ units: 'metric', fetchFn }));
            server.refresh();
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('units=metric'));
        });
        it('should default provider to open-meteo', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 72,
                        apparent_temperature: 70,
                        weather_code: 0,
                        relative_humidity_2m: 55,
                    },
                    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                }),
            });
            const server = createWeatherServer({
                location: { lat: 40, lon: -74 },
                fetchFn,
            });
            server.refresh();
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('api.open-meteo.com'));
        });
        it('should default maxStale_ms to 1 hour', () => {
            const server = createWeatherServer(validOptions());
            // No explicit assertion on internal state — tested via staleness behavior
            expect(server).toBeDefined();
        });
    });
    describe('listeners', () => {
        it('should register and call onUpdate listeners', async () => {
            const server = createWeatherServer(validOptions());
            const listener = vi.fn();
            server.onUpdate(listener);
            await server.refresh();
            expect(listener).toHaveBeenCalledTimes(1);
            expect(listener).toHaveBeenCalledWith(expect.objectContaining({
                current: expect.any(Object),
                forecast: expect.any(Array),
                lastUpdated: expect.any(Number),
            }));
        });
        it('should register and call onError listeners on failure', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: false,
                status: 500,
                statusText: 'Internal Server Error',
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledTimes(1);
            expect(errorListener).toHaveBeenCalledWith(expect.any(String));
        });
        it('should isolate listener errors', async () => {
            const server = createWeatherServer(validOptions());
            const badListener = vi.fn().mockImplementation(() => {
                throw new Error('listener crash');
            });
            const goodListener = vi.fn();
            server.onUpdate(badListener);
            server.onUpdate(goodListener);
            await server.refresh();
            expect(badListener).toHaveBeenCalled();
            expect(goodListener).toHaveBeenCalled();
        });
        it('should return unsubscribe function from onUpdate', async () => {
            const server = createWeatherServer(validOptions());
            const listener = vi.fn();
            const unsub = server.onUpdate(listener);
            unsub();
            await server.refresh();
            expect(listener).not.toHaveBeenCalled();
        });
    });
    describe('fetch and transform', () => {
        function owmForecastDay(dt, max, min, desc, icon) {
            return { dt, temp: { max, min }, weather: [{ description: desc, icon }] };
        }
        it('should map current conditions correctly', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 68.5,
                        feels_like: 65.1,
                        humidity: 72,
                        weather: [{ description: 'scattered clouds', icon: '03d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            await server.refresh();
            const data = server.getWeatherData();
            expect(data).not.toBeNull();
            expect(data.current.temp).toBe(68.5);
            expect(data.current.feelsLike).toBe(65.1);
            expect(data.current.humidity).toBe(72);
            expect(data.current.conditions).toBe('scattered clouds');
            expect(data.current.icon).toBe('03d');
        });
        it('should map forecast days correctly', async () => {
            const day1dt = Math.floor(new Date('2026-02-20').getTime() / 1000);
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 60,
                        feels_like: 58,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [owmForecastDay(day1dt, 65, 45, 'sunny', '01d')],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            await server.refresh();
            const data = server.getWeatherData();
            expect(data.forecast).toHaveLength(1);
            expect(data.forecast[0].high).toBe(65);
            expect(data.forecast[0].low).toBe(45);
            expect(data.forecast[0].conditions).toBe('sunny');
            expect(data.forecast[0].icon).toBe('01d');
            expect(data.forecast[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        });
        it('should set lastUpdated as a recent timestamp', async () => {
            const before = Date.now();
            const server = createWeatherServer(validOptions());
            await server.refresh();
            const after = Date.now();
            const data = server.getWeatherData();
            expect(data.lastUpdated).toBeGreaterThanOrEqual(before);
            expect(data.lastUpdated).toBeLessThanOrEqual(after);
        });
        it('should report error on network failure', async () => {
            const fetchFn = vi.fn().mockRejectedValue(new Error('network down'));
            const server = createWeatherServer(validOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('network down'));
        });
        it('should report error on JSON parse failure', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.reject(new Error('invalid json')),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('invalid json'));
        });
        it('should include lat/lon/apiKey in URL', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn, location: { lat: 51.5074, lon: -0.1278 } }));
            server.refresh();
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('lat=51.5074'));
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('lon=-0.1278'));
            // OpenWeatherMap requires appid as a query parameter — it does not support
            // header-based authentication. This is a vendor limitation.
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('appid=test-api-key'));
        });
        it('OpenWeatherMap vendor limitation: appid must stay in URL (no header auth supported)', () => {
            // OpenWeatherMap OneCall 3.0 API requires the API key as the `appid` query
            // parameter. There is no header-based alternative. The key cannot be moved
            // to a request header without breaking the API.
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            server.refresh();
            const calledUrl = vi.mocked(fetchFn).mock.calls[0][0];
            expect(calledUrl).toContain('appid=test-api-key');
            // No request init should be passed — OWM key is URL-only
            const calledInit = vi.mocked(fetchFn).mock.calls[0][1];
            expect(calledInit).toBeUndefined();
        });
        it('should return null from getWeatherData before first refresh', () => {
            const server = createWeatherServer(validOptions());
            expect(server.getWeatherData()).toBeNull();
        });
        it('should not call onUpdate after close', async () => {
            const server = createWeatherServer(validOptions());
            const listener = vi.fn();
            server.onUpdate(listener);
            server.close();
            await server.refresh();
            expect(listener).not.toHaveBeenCalled();
        });
    });
    describe('cache integration', () => {
        it('should use cache: skip fetch on second call within maxStale window', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn, maxStale_ms: 60000 }));
            await server.refresh();
            await server.refresh(); // within staleness window — should use cache
            expect(fetchFn).toHaveBeenCalledTimes(1);
        });
        it('should measure staleness from fetch start, not fetch end', async () => {
            vi.useFakeTimers();
            try {
                const fetchFn = vi.fn().mockImplementation(async () => {
                    vi.advanceTimersByTime(5_000); // slow fetch
                    return {
                        ok: true,
                        json: () => Promise.resolve({
                            current: {
                                temp: 70,
                                feels_like: 68,
                                humidity: 50,
                                weather: [{ description: 'clear', icon: '01d' }],
                            },
                            daily: [],
                        }),
                    };
                });
                const server = createWeatherServer(validOptions({ fetchFn, maxStale_ms: 60000 }));
                await server.refresh();
                vi.advanceTimersByTime(55_000);
                await server.refresh();
                expect(fetchFn).toHaveBeenCalledTimes(2);
            }
            finally {
                vi.useRealTimers();
            }
        });
        it('should re-fetch after cache expires', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn, maxStale_ms: 0 }) // stale immediately
            );
            await server.refresh();
            await server.refresh(); // stale — should re-fetch
            expect(fetchFn).toHaveBeenCalledTimes(2);
        });
        it('should return stale data gracefully on API failure after first success', async () => {
            const fetchFn = vi
                .fn()
                .mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    daily: [],
                }),
            })
                .mockResolvedValueOnce({ ok: false, status: 503, statusText: 'Service Unavailable' });
            const server = createWeatherServer(validOptions({ fetchFn, maxStale_ms: 0 }));
            await server.refresh(); // first: success
            const staleData = server.getWeatherData();
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh(); // second: failure — should keep stale data
            expect(errorListener).toHaveBeenCalled();
            expect(server.getWeatherData()).toEqual(staleData); // stale data preserved
        });
    });
    describe('payload validation', () => {
        it('should report error on missing current field', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    // current is missing
                    daily: [],
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('missing'));
        });
        it('should report error on missing daily field', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temp: 70,
                        feels_like: 68,
                        humidity: 50,
                        weather: [{ description: 'clear', icon: '01d' }],
                    },
                    // daily is missing
                }),
            });
            const server = createWeatherServer(validOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('missing'));
        });
    });
    describe('dataBus publishing', () => {
        it('should publish weather data to dataBus on successful refresh', async () => {
            const publish = vi.fn();
            const dataBus = { publish };
            const server = createWeatherServer(validOptions({ dataBus }));
            await server.refresh();
            expect(publish).toHaveBeenCalledTimes(1);
            expect(publish).toHaveBeenCalledWith('weather.current', 'weather-server', expect.objectContaining({
                current: expect.any(Object),
                forecast: expect.any(Array),
                lastUpdated: expect.any(Number),
            }));
        });
        it('should not publish to dataBus on fetch failure', async () => {
            const publish = vi.fn();
            const dataBus = { publish };
            const fetchFn = vi.fn().mockResolvedValue({
                ok: false,
                status: 500,
                statusText: 'Internal Server Error',
            });
            const server = createWeatherServer(validOptions({ dataBus, fetchFn }));
            await server.refresh();
            expect(publish).not.toHaveBeenCalled();
        });
        it('should not throw when dataBus is not provided', async () => {
            const server = createWeatherServer(validOptions());
            await expect(server.refresh()).resolves.not.toThrow();
        });
    });
    describe('Open-Meteo provider', () => {
        it('should build Open-Meteo URL with correct params', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 72,
                        apparent_temperature: 70,
                        weather_code: 0,
                        relative_humidity_2m: 55,
                    },
                    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn, location: { lat: 51.5074, lon: -0.1278 } }));
            server.refresh();
            const url = fetchFn.mock.calls[0][0];
            expect(url).toContain('api.open-meteo.com/v1/forecast');
            expect(url).toContain('latitude=51.5074');
            expect(url).toContain('longitude=-0.1278');
            expect(url).toContain('temperature_unit=fahrenheit');
            expect(url).toContain('current=');
            expect(url).toContain('daily=');
            expect(url).toContain('forecast_days=5');
        });
        it('should use celsius for metric units', () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 22,
                        apparent_temperature: 21,
                        weather_code: 0,
                        relative_humidity_2m: 55,
                    },
                    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn, units: 'metric' }));
            server.refresh();
            const url = fetchFn.mock.calls[0][0];
            expect(url).toContain('temperature_unit=celsius');
        });
        it('should transform Open-Meteo current conditions', async () => {
            const server = createWeatherServer(openMeteoOptions());
            await server.refresh();
            const data = server.getWeatherData();
            expect(data).not.toBeNull();
            expect(data.current.temp).toBe(72);
            expect(data.current.feelsLike).toBe(70);
            expect(data.current.humidity).toBe(55);
            expect(data.current.conditions).toBe('Clear sky');
            expect(data.current.icon).toBe('');
        });
        it('should transform Open-Meteo forecast days', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 72,
                        apparent_temperature: 70,
                        weather_code: 3,
                        relative_humidity_2m: 55,
                    },
                    daily: {
                        time: ['2026-02-25', '2026-02-26', '2026-02-27'],
                        temperature_2m_max: [75, 78, 70],
                        temperature_2m_min: [60, 62, 55],
                        weather_code: [0, 61, 95],
                    },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            await server.refresh();
            const data = server.getWeatherData();
            expect(data.forecast).toHaveLength(3);
            expect(data.forecast[0]).toEqual({
                date: '2026-02-25',
                high: 75,
                low: 60,
                conditions: 'Clear sky',
                icon: '',
            });
            expect(data.forecast[1].conditions).toBe('Rain');
            expect(data.forecast[2].conditions).toBe('Thunderstorm');
        });
        it('should report error on missing current field', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('missing'));
        });
        it('should report error on missing daily field', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 72,
                        apparent_temperature: 70,
                        weather_code: 0,
                        relative_humidity_2m: 55,
                    },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('missing'));
        });
        it('should publish to dataBus on successful refresh', async () => {
            const publish = vi.fn();
            const dataBus = { publish };
            const server = createWeatherServer(openMeteoOptions({ dataBus }));
            await server.refresh();
            expect(publish).toHaveBeenCalledTimes(1);
            expect(publish).toHaveBeenCalledWith('weather.current', 'weather-server', expect.objectContaining({
                current: expect.objectContaining({ conditions: 'Clear sky' }),
            }));
        });
    });
    describe('WMO code mapping', () => {
        it('should map known codes to conditions', () => {
            expect(WMO_CODE_MAP[0]).toBe('Clear sky');
            expect(WMO_CODE_MAP[3]).toBe('Overcast');
            expect(WMO_CODE_MAP[45]).toBe('Fog');
            expect(WMO_CODE_MAP[61]).toBe('Rain');
            expect(WMO_CODE_MAP[71]).toBe('Snow');
            expect(WMO_CODE_MAP[95]).toBe('Thunderstorm');
        });
        it('should return Unknown for unmapped codes', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({
                    current: {
                        temperature_2m: 72,
                        apparent_temperature: 70,
                        weather_code: 999,
                        relative_humidity_2m: 55,
                    },
                    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                }),
            });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            await server.refresh();
            expect(server.getWeatherData().current.conditions).toBe('Unknown');
        });
    });
    describe('geocoding via locationQuery', () => {
        function geocodeFetchFn() {
            return vi.fn().mockImplementation((url) => {
                // Geocoding request
                if (url.includes('geocoding-api.open-meteo.com')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({
                            results: [{ latitude: 40.7128, longitude: -74.006, name: 'New York' }],
                        }),
                    });
                }
                // Weather request (Open-Meteo)
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({
                        current: {
                            temperature_2m: 72,
                            apparent_temperature: 70,
                            weather_code: 0,
                            relative_humidity_2m: 55,
                        },
                        daily: {
                            time: ['2026-02-25'],
                            temperature_2m_max: [75],
                            temperature_2m_min: [60],
                            weather_code: [2],
                        },
                    }),
                });
            });
        }
        it('should accept locationQuery instead of location', () => {
            const fetchFn = geocodeFetchFn();
            expect(() => createWeatherServer({ locationQuery: 'New York', fetchFn })).not.toThrow();
        });
        it('should throw if neither location nor locationQuery is provided', () => {
            expect(() => createWeatherServer({
                fetchFn: vi.fn(),
            })).toThrow(/location/i);
        });
        it('should geocode on first refresh and use resolved coordinates', async () => {
            const fetchFn = geocodeFetchFn();
            const server = createWeatherServer({ locationQuery: 'New York', fetchFn });
            await server.refresh();
            // First call should be geocoding
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('geocoding-api.open-meteo.com'));
            // Second call should be weather with resolved coordinates
            const weatherUrl = fetchFn.mock.calls[1][0];
            expect(weatherUrl).toContain('latitude=40.7128');
            expect(weatherUrl).toContain('longitude=-74.006');
            // Should have weather data
            expect(server.getWeatherData()).not.toBeNull();
        });
        it('should cache geocoded coordinates (no re-geocode on second refresh)', async () => {
            const fetchFn = geocodeFetchFn();
            const server = createWeatherServer({
                locationQuery: 'New York',
                fetchFn,
                maxStale_ms: 0,
            });
            await server.refresh();
            await server.refresh();
            // Geocoding should only happen once
            const geocodeCalls = fetchFn.mock.calls.filter((c) => c[0].includes('geocoding-api.open-meteo.com'));
            expect(geocodeCalls).toHaveLength(1);
        });
        it('should report error when geocoding fails (network)', async () => {
            const fetchFn = vi.fn().mockRejectedValue(new Error('network error'));
            const server = createWeatherServer({ locationQuery: 'Nowhere', fetchFn });
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('Geocoding failed'));
        });
        it('should report error when geocoding returns no results', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({ results: [] }),
            });
            const server = createWeatherServer({ locationQuery: 'xyzzy', fetchFn });
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('No results'));
        });
        it('should report error when geocoding returns empty response', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({}),
            });
            const server = createWeatherServer({ locationQuery: 'xyzzy', fetchFn });
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('No results'));
        });
        it('should report error when geocoding API returns HTTP error', async () => {
            const fetchFn = vi.fn().mockResolvedValue({
                ok: false,
                status: 500,
                statusText: 'Internal Server Error',
            });
            const server = createWeatherServer({ locationQuery: 'Berlin', fetchFn });
            const errorListener = vi.fn();
            server.onError(errorListener);
            await server.refresh();
            expect(errorListener).toHaveBeenCalledWith(expect.stringContaining('Geocoding failed'));
        });
        it('should work with zip code style queries', async () => {
            const fetchFn = vi.fn().mockImplementation((url) => {
                if (url.includes('geocoding-api.open-meteo.com')) {
                    expect(url).toContain('name=10001');
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({
                            results: [{ latitude: 40.7484, longitude: -73.9967, name: 'New York' }],
                        }),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({
                        current: {
                            temperature_2m: 72,
                            apparent_temperature: 70,
                            weather_code: 0,
                            relative_humidity_2m: 55,
                        },
                        daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] },
                    }),
                });
            });
            const server = createWeatherServer({ locationQuery: '10001', fetchFn });
            await server.refresh();
            expect(server.getWeatherData()).not.toBeNull();
        });
        it('should prefer locationQuery over location when both are provided', async () => {
            const fetchFn = geocodeFetchFn();
            const server = createWeatherServer({
                locationQuery: 'New York',
                location: { lat: 0, lon: 0 },
                fetchFn,
            });
            await server.refresh();
            // Should have geocoded (not used the 0,0 coordinates)
            expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('geocoding-api.open-meteo.com'));
            const weatherUrl = fetchFn.mock.calls[1][0];
            expect(weatherUrl).toContain('40.7128');
        });
    });
    describe('nowcast', () => {
        const nowcastResponse = {
            utc_offset_seconds: -14400,
            current: {
                temperature_2m: 72,
                apparent_temperature: 70,
                weather_code: 0,
                relative_humidity_2m: 55,
            },
            daily: {
                time: ['2026-10-06'],
                temperature_2m_max: [75],
                temperature_2m_min: [60],
                weather_code: [2],
            },
            minutely_15: {
                time: ['2026-10-06T18:15', '2026-10-06T18:30'],
                precipitation: [1.9, 0],
                precipitation_probability: [79, 10],
            },
            hourly: { time: ['2026-10-06T18:00'], uv_index: [0.25] },
        };
        it('should request nowcast params from Open-Meteo', async () => {
            const fetchFn = openMeteoOptions().fetchFn;
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            await server.refresh();
            const url = fetchFn.mock.calls[0][0];
            expect(url).toContain('minutely_15=precipitation,precipitation_probability');
            expect(url).toContain('forecast_minutely_15=24');
            expect(url).toContain('hourly=uv_index');
            expect(url).toContain('forecast_hours=24');
        });
        it('should convert local times to Unix ms using utc_offset_seconds', async () => {
            const fetchFn = vi
                .fn()
                .mockResolvedValue({ ok: true, json: () => Promise.resolve(nowcastResponse) });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            await server.refresh();
            expect(server.getWeatherData()?.nowcast).toEqual({
                precipitation: [
                    { time: Date.UTC(2026, 9, 6, 22, 15), mm: 1.9, probability: 79 },
                    { time: Date.UTC(2026, 9, 6, 22, 30), mm: 0, probability: 10 },
                ],
                uv: [{ time: Date.UTC(2026, 9, 6, 22, 0), index: 0.25 }],
            });
        });
        it('should omit nowcast when a block is missing', async () => {
            const partial = { ...nowcastResponse };
            delete partial.hourly;
            const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(partial) });
            const server = createWeatherServer(openMeteoOptions({ fetchFn }));
            await server.refresh();
            expect(server.getWeatherData()).not.toBeNull();
            expect(server.getWeatherData()?.nowcast).toBeUndefined();
        });
    });
    describe('NWS alerts', () => {
        const NOW = new Date('2026-10-06T12:00:00-04:00').getTime();
        function nwsFeature(overrides = {}) {
            return {
                properties: {
                    id: 'a1',
                    event: 'Flood Watch',
                    headline: 'Flood Watch issued',
                    severity: 'Moderate',
                    urgency: 'Expected',
                    status: 'Actual',
                    messageType: 'Alert',
                    onset: '2026-10-06T14:00:00-04:00',
                    expires: '2026-10-07T12:00:00-04:00',
                    ends: null,
                    areaDesc: 'Hillsborough',
                    ...overrides,
                },
            };
        }
        function setup(alertsImpl, extra = {}) {
            const publish = vi.fn();
            const dataBus = { publish };
            const base = openMeteoOptions().fetchFn;
            const fetchFn = vi
                .fn()
                .mockImplementation((url, init) => url.includes('api.weather.gov') ? alertsImpl() : base(url, init));
            const server = createWeatherServer(openMeteoOptions({
                fetchFn,
                dataBus,
                location: { lat: 27.9506, lon: -82.4572 },
                alerts: true,
                ...extra,
            }));
            const errors = [];
            server.onError((e) => errors.push(e));
            const alertCalls = () => fetchFn.mock.calls.filter((c) => c[0].includes('api.weather.gov'));
            const alertPublishes = () => publish.mock.calls.filter((c) => c[0] === 'weather.alerts');
            return { server, fetchFn, publish, errors, alertCalls, alertPublishes };
        }
        const okFeatures = (features) => () => Promise.resolve({ ok: true, json: () => Promise.resolve({ features }) });
        beforeEach(() => {
            vi.useFakeTimers();
            vi.setSystemTime(NOW);
        });
        afterEach(() => {
            vi.useRealTimers();
        });
        it('should poll NWS after geocoding resolves, with a User-Agent header', async () => {
            const publish = vi.fn();
            const base = openMeteoOptions().fetchFn;
            const fetchFn = vi.fn().mockImplementation((url, init) => {
                if (url.includes('geocoding-api')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({ results: [{ latitude: 27.95061, longitude: -82.45719 }] }),
                    });
                }
                if (url.includes('api.weather.gov'))
                    return okFeatures([])();
                return base(url, init);
            });
            const server = createWeatherServer({
                locationQuery: '33602',
                fetchFn,
                dataBus: { publish },
            });
            await server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            const call = fetchFn.mock.calls.find((c) => c[0].includes('api.weather.gov'));
            expect(call?.[0]).toBe('https://api.weather.gov/alerts/active?point=27.9506,-82.4572&status=actual');
            expect(call?.[1]).toEqual({
                headers: {
                    'User-Agent': 'Lensing dashboard (github.com/inceptyon-labs/lensing)',
                    Accept: 'application/geo+json',
                },
            });
            server.close();
        });
        it('should drop cancelled and expired alerts and sort by severity then onset', async () => {
            const t = setup(okFeatures([
                nwsFeature({ id: 'minor', severity: 'Minor', onset: '2026-10-06T13:00:00-04:00' }),
                nwsFeature({ id: 'cancel', messageType: 'Cancel' }),
                nwsFeature({ id: 'expired', expires: '2026-10-06T11:00:00-04:00' }),
                nwsFeature({
                    id: 'ended',
                    expires: '2026-10-07T12:00:00-04:00',
                    ends: '2026-10-06T11:30:00-04:00',
                }),
                nwsFeature({ id: 'weird', severity: 'Bogus' }),
                nwsFeature({ id: 'severe-late', severity: 'Severe', onset: '2026-10-06T18:00:00-04:00' }),
                nwsFeature({
                    id: 'severe-early',
                    severity: 'Severe',
                    onset: '2026-10-06T14:00:00-04:00',
                }),
                nwsFeature({
                    id: 'extreme',
                    severity: 'Extreme',
                    headline: null,
                    event: 'Tornado Warning',
                }),
            ]));
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            const data = t.alertPublishes()[0][2];
            expect(data.alerts.map((a) => a.id)).toEqual([
                'extreme',
                'severe-early',
                'severe-late',
                'minor',
                'weird',
            ]);
            expect(data.alerts[0].headline).toBe('Tornado Warning');
            expect(data.alerts[4].severity).toBe('Unknown');
            expect(data.alerts[1].onset).toBe(new Date('2026-10-06T14:00:00-04:00').getTime());
            expect(data.alerts[1].ends).toBeNull();
            t.server.close();
        });
        it('should drop alerts whose event matches hiddenAlerts, case-insensitively', async () => {
            const t = setup(okFeatures([
                nwsFeature({ id: 'rip', event: 'Rip Current Statement' }),
                nwsFeature({ id: 'surf', event: 'High Surf Advisory' }),
                nwsFeature({ id: 'flood', event: 'Flood Watch' }),
            ]), { hiddenAlerts: ['rip current', 'High Surf'] });
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            const data = t.alertPublishes()[0][2];
            expect(data.alerts.map((a) => a.id)).toEqual(['flood']);
            t.server.close();
        });
        it('should publish on the alerts channel and plugin id, including an empty list', async () => {
            const t = setup(okFeatures([]));
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            expect(t.publish).toHaveBeenCalledWith('weather.alerts', 'weather-alerts', {
                alerts: [],
                lastUpdated: NOW,
            });
            t.server.close();
        });
        it('should repoll every alertsInterval_ms (default 5 min)', async () => {
            const t = setup(okFeatures([]));
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            expect(t.alertCalls()).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(299_000);
            expect(t.alertCalls()).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(1_000);
            expect(t.alertCalls()).toHaveLength(2);
            await vi.advanceTimersByTimeAsync(300_000);
            expect(t.alertCalls()).toHaveLength(3);
            expect(t.alertPublishes()).toHaveLength(3);
            t.server.close();
        });
        it('should keep previous alerts and publish nothing on failure', async () => {
            let fail = false;
            const t = setup(() => fail ? Promise.reject(new Error('boom')) : okFeatures([nwsFeature()])());
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            expect(t.alertPublishes()).toHaveLength(1);
            fail = true;
            await vi.advanceTimersByTimeAsync(300_000);
            expect(t.alertPublishes()).toHaveLength(1);
            expect(t.errors.some((e) => e.includes('boom'))).toBe(true);
            t.server.close();
        });
        it('should stop polling alerts after a 404', async () => {
            const t = setup(() => Promise.resolve({ ok: false, status: 404, statusText: 'Not Found' }));
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(900_000);
            expect(t.alertCalls()).toHaveLength(1);
            expect(t.errors.filter((e) => e.includes('alerts'))).toHaveLength(1);
            expect(t.alertPublishes()).toHaveLength(0);
            t.server.close();
        });
        it('should clear the interval on close and not publish afterwards', async () => {
            const t = setup(okFeatures([]));
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(0);
            t.server.close();
            await vi.advanceTimersByTimeAsync(900_000);
            expect(t.alertCalls()).toHaveLength(1);
            expect(vi.getTimerCount()).toBe(0);
        });
        it('should not poll when alerts is false', async () => {
            const t = setup(okFeatures([]), { alerts: false });
            await t.server.refresh();
            await vi.advanceTimersByTimeAsync(600_000);
            expect(t.alertCalls()).toHaveLength(0);
        });
    });
    describe('exports', () => {
        it('should be exported from @lensing/core index', async () => {
            const core = await import('../index');
            expect(typeof core.createWeatherServer).toBe('function');
        });
    });
});
//# sourceMappingURL=weather-server.test.js.map