import { computed, ref } from "vue";
import {
  clearToken,
  getToken,
  setMediaToken,
  setToken,
} from "../services/api.service";
import * as authService from "../services/auth.service";
import { usePrivacy } from "./usePrivacy";
import type {
  AuthUserRecord,
  LoginCredentials,
  PermissionRecord,
  RoleSummary,
} from "../types";

const currentUser = ref<AuthUserRecord | null>(null);
const currentRoles = ref<RoleSummary[]>([]);
const currentPermissions = ref<PermissionRecord[]>([]);

const isAuthenticated = computed(() => Boolean(currentUser.value));

function hasToken() {
  return Boolean(getToken());
}

function clearAuthState() {
  usePrivacy().clear();
  clearToken();
  currentUser.value = null;
  currentRoles.value = [];
  currentPermissions.value = [];
}

async function loginWithCredentials(credentials: LoginCredentials) {
  const payload = await authService.login(credentials);
  setToken(payload.token, payload.media_token);
  currentUser.value = payload.user;
  currentRoles.value = payload.roles;
  currentPermissions.value = payload.permissions;
  void usePrivacy().refresh();
}

async function loadCurrentUser() {
  const me = await authService.fetchCurrentUser();
  if (me.media_token) setMediaToken(me.media_token);
  currentUser.value = me.user;
  currentRoles.value = me.roles;
  currentPermissions.value = me.permissions;
  void usePrivacy().refresh();
  return me.user;
}

async function logout() {
  // The API ends this session's unlock with the session.
  await authService.logout().catch(() => undefined);
  clearAuthState();
}

export function useAuth() {
  return {
    currentUser,
    currentRoles,
    currentPermissions,
    isAuthenticated,
    hasToken,
    loginWithCredentials,
    loadCurrentUser,
    logout,
    clearAuthState,
  };
}
