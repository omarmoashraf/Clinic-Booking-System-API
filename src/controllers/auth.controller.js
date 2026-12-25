import config from '../config/index.js';
import * as authService from '../services/auth.service.js';

const { name: COOKIE_NAME, ...cookieSettings } = config.refreshCookie;

/**
 * The refresh token travels only in an HttpOnly cookie scoped to the auth
 * routes, so page scripts can never read it and it is not sent to any other
 * endpoint (docs/adr/0003-refresh-token-cookie.md).
 */
const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: cookieSettings.secure,
  sameSite: cookieSettings.sameSite,
  path: cookieSettings.path,
  maxAge: config.jwt.refreshTokenLifetimeMs,
});

const sendSession = (res, statusCode, { refreshToken, ...session }) => {
  res.cookie(COOKIE_NAME, refreshToken, refreshCookieOptions());
  res.status(statusCode).json({ status: 'success', data: session });
};

const readRefreshCookie = (req) => req.cookies?.[COOKIE_NAME];

const clearRefreshCookie = (res) => {
  const { maxAge: _maxAge, ...options } = refreshCookieOptions();
  res.clearCookie(COOKIE_NAME, options);
};

export const register = async (req, res) => {
  const user = await authService.register(req.body);
  res.status(201).json({ status: 'success', data: user });
};

export const login = async (req, res) => {
  sendSession(res, 200, await authService.login(req.body.email, req.body.password));
};

export const refresh = async (req, res) => {
  const token = readRefreshCookie(req);
  try {
    sendSession(res, 200, await authService.refresh(token ?? ''));
  } catch (error) {
    // A rejected refresh token is dead; stop the browser from resending it.
    clearRefreshCookie(res);
    throw error;
  }
};

export const logout = async (req, res) => {
  await authService.logout(readRefreshCookie(req));
  clearRefreshCookie(res);
  res.status(204).send();
};
