import { ID, account, functions } from "./appwrite.config";
import appwriteConfig from "./appwrite.config";
import type { Models } from "react-native-appwrite";
import type { User } from "../types";
import { showAppwriteError } from "./notifications";
import { isUnauthorizedError } from "./errorHandler";
import { mapPasswordResetScreenError } from "./passwordResetErrors";
import { userProfileService } from "./userProfile.service";
import { MAGIC_URL_LINK, PASSWORD_RESET_LINK } from "../constants/deepLinks";

export interface SignUpParams {
  email: string;
  password: string;
  name?: string;
  nickname?: string;
  type?: string;
}

export const signUp = async ({ 
  email, 
  password, 
  name, 
  nickname, 
  type 
}: SignUpParams): Promise<Models.User<Models.Preferences>> => {
  try {
    const newAccount = await account.create(
      ID.unique(),
      email,
      password,
      name
    );

    if (!newAccount) {
      throw new Error('Failed to create account');
    }

    await signIn(email, password);

    try {
      await userProfileService.createUserProfile({
        auth_id: newAccount.$id,
        full_name: name || email.split('@')[0],
        nickname: nickname || '',
        type: type || 'patient',
      });
    } catch (profileError: any) {
      // Profile creation failed, but account is created
    }

    return newAccount;
  } catch (error: unknown) {
    showAppwriteError(error, { skipUnauthorized: true });
    throw error;
  }
};

export const signIn = async (
  email: string,
  password: string
): Promise<Models.Session> => {
  try {
    const existingSession = await getCurrentSession();
    if (existingSession) {
      try {
        await account.deleteSession('current');
      } catch (deleteError) {
        // Ignore delete errors
      }
    }

    const session = await account.createEmailPasswordSession(email, password);

    // This used to also call invitationService.acceptInvitationByEmail(email)
    // here unconditionally — a holdover from the old magic-link flow, where
    // matching the signed-in email was the only acceptance signal available.
    // It raced ahead of the code-based redemption in authStore's
    // redeemPendingCodeIfAny (which runs after signIn/signUp resolve),
    // silently marking the invitation accepted by email match alone —
    // without setting inviteeId — before the real redemption logic ever
    // got a chance to run, so it always found the invitation already
    // non-pending and threw (swallowed silently, no confirmation shown).
    // Removed: the code-based path is now the only acceptance mechanism.
    return session;
  } catch (error: unknown) {
    const isInvalidCredentials = isUnauthorizedError(error);
    if (!isInvalidCredentials) {
      showAppwriteError(error, { skipUnauthorized: true });
    }
    throw error;
  }
};

export const getCurrentSession = async (): Promise<Models.Session | null> => {
  try {
    const session = await account.getSession('current');
    return session;
  } catch (error: unknown) {
    if (isUnauthorizedError(error)) {
      return null;
    }
    showAppwriteError(error, { skipUnauthorized: true });
    return null;
  }
};

export const getCurrentUser = async (): Promise<Models.User<Models.Preferences> | null> => {
  try {
    const user = await account.get();
    return user;
  } catch (error: unknown) {
    if (isUnauthorizedError(error)) {
      return null;
    }
    showAppwriteError(error, { skipUnauthorized: true });
    return null;
  }
};

export const signOut = async (): Promise<void> => {
  try {
    await account.deleteSession('current');
  } catch (error: unknown) {
    if (isUnauthorizedError(error)) {
      return;
    }
  }
};

export const createPasswordRecovery = async (
  email: string,
  url?: string
): Promise<void> => {
  if (!appwriteConfig.passwordResetFunctionId) {
    throw new Error(
      'APPWRITE_PASSWORD_RESET_FUNCTION_ID is not configured. Please check your .env file.'
    );
  }

  try {
    // Use the admin redirect app for deep linking - opens app if installed, falls back to the web redirect if not.
    // The app will intercept /reset-password path via Universal Links/App Links
    // Website will open at root (/) when app is not installed
    const deepLink = url || PASSWORD_RESET_LINK;

    const execution = await functions.createExecution({
      functionId: appwriteConfig.passwordResetFunctionId,
      body: JSON.stringify({ email, deepLink }),
      async: false,
    });

    let result: { success?: boolean; message?: string } = {};
    try {
      result = execution.responseBody ? JSON.parse(execution.responseBody) : {};
    } catch {
      // Fall through to the generic error below.
    }

    if (execution.responseStatusCode >= 400 || !result.success) {
      throw new Error(result.message || 'Failed to send recovery email');
    }
  } catch (error: unknown) {
    throw error;
  }
};

// Confirms the users.createToken secret on the server. The function sets the
// password with the server Users API (no old password) and deletes the
// temporary session it opened. This client never calls createSession, so a
// failed reset cannot leave a session on the device.
export const updatePasswordRecovery = async (
  userId: string,
  secret: string,
  password: string
): Promise<void> => {
  if (!appwriteConfig.passwordResetFunctionId) {
    throw new Error(mapPasswordResetScreenError(
      new Error('APPWRITE_PASSWORD_RESET_FUNCTION_ID is not configured. Please check your .env file.')
    ));
  }

  let execution;
  try {
    execution = await functions.createExecution({
      functionId: appwriteConfig.passwordResetFunctionId,
      body: JSON.stringify({ action: 'confirm', userId, secret, password }),
      async: false,
    });
  } catch (error: unknown) {
    throw new Error(mapPasswordResetScreenError(error));
  }

  let result: { success?: boolean; message?: string; reason?: string } = {};
  try {
    result = execution.responseBody ? JSON.parse(execution.responseBody) : {};
  } catch {
    throw new Error(mapPasswordResetScreenError(null));
  }

  if (execution.responseStatusCode >= 400 || !result.success) {
    throw new Error(mapPasswordResetScreenError({
      message: result.message,
      reason: result.reason,
    }));
  }
};

export const isAuthenticated = async (): Promise<boolean> => {
  try {
    const user = await getCurrentUser();
    return !!user;
  } catch (error) {
    return false;
  }
};

// Sends the sign-in / email-verification link through the send-magic-url-email
// Appwrite function so it goes out via Brevo.
//
// This previously called account.createMagicURLToken(), which uses Appwrite's
// own built-in mailer. That is why invite and verification mail kept arriving
// branded as Appwrite even after the invitation and password-reset flows had
// already been moved to Brevo.
export const createMagicURLToken = async (
  email: string,
  url?: string
): Promise<void> => {
  if (!appwriteConfig.magicUrlFunctionId) {
    throw new Error(
      'APPWRITE_MAGIC_URL_FUNCTION_ID is not configured. Please check your .env file.'
    );
  }

  const deepLink = url || MAGIC_URL_LINK;

  const execution = await functions.createExecution({
    functionId: appwriteConfig.magicUrlFunctionId,
    body: JSON.stringify({ email, deepLink }),
    async: false,
  });

  let result: { success?: boolean; message?: string } = {};
  try {
    result = execution.responseBody ? JSON.parse(execution.responseBody) : {};
  } catch {
    // Fall through to the generic error below.
  }

  if (execution.responseStatusCode >= 400 || !result.success) {
    throw new Error(result.message || 'Failed to send verification email');
  }
};

export type MagicURLSessionResult = {
  session: Models.Session;
  /** False only when this session observed that no user profile existed yet. */
  profileExisted: boolean;
};

export const createMagicURLSession = async (
  userId: string,
  secret: string
): Promise<MagicURLSessionResult> => {
  try {
    const existingSession = await getCurrentSession();
    if (existingSession) {
      try {
        await account.deleteSession('current');
      } catch (deleteError) {
        // Ignore delete errors
      }
    }

    const session = await account.createSession({
      userId,
      secret,
    });
    
    // Get user after session creation
    const user = await getCurrentUser();
    
    // Unknown or failed profile reads stay "existed" so a later retry cannot
    // count an account we could not prove was new. A missing row is the
    // first-session marker for server-created invitation and magic-link users.
    let profileExisted = true;
    if (user) {
      try {
        const existingProfile = await userProfileService.getUserProfileByAuthId(user.$id);
        profileExisted = Boolean(existingProfile);
        if (!existingProfile) {
          await userProfileService.createUserProfile({
            auth_id: user.$id,
            full_name: user.name || user.email?.split('@')[0] || '',
            nickname: '',
            type: 'patient',
          });
        }
      } catch (profileError: any) {
        // Profile creation/check failed, but session is created - don't block login
        console.error('User profile check/create error:', profileError);
      }

      // This used to also call invitationService.acceptInvitationByEmail()
      // here — see the comment in signIn() above for why that raced against
      // and broke the code-based redemption path. Removed for the same reason.
    }

    return { session, profileExisted };
  } catch (error: unknown) {
    const isInvalidCredentials = isUnauthorizedError(error);
    if (!isInvalidCredentials) {
      showAppwriteError(error, { skipUnauthorized: true });
    }
    throw error;
  }
};

export const deleteAccount = async (): Promise<void> => {
  try {
    const currentUser = await getCurrentUser();
    
    if (!currentUser) {
      throw new Error('No authenticated user found');
    }

    try {
      const userProfile = await userProfileService.getUserProfileByAuthId(currentUser.$id);
      if (userProfile && userProfile.$id) {
        await userProfileService.deleteUserProfile(userProfile.$id);
      }
    } catch (profileError) {
      // Ignore profile deletion errors
    }

    try {
      await account.updateStatus();
    } catch (statusError) {
      // Ignore status update errors
    }

    await signOut();
  } catch (error: unknown) {
    showAppwriteError(error, { skipUnauthorized: true });
    throw error;
  }
};

export const mapAppwriteUserToUser = (
  appwriteUser: Models.User<Models.Preferences>
): User => {
  return {
    id: appwriteUser.$id,
    email: appwriteUser.email,
    name: appwriteUser.name || appwriteUser.email,
    role: (appwriteUser.prefs as Models.Preferences & { role?: string })?.role || "user",
    createdAt: appwriteUser.$createdAt,
  };
};
