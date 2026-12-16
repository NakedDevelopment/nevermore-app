import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../store/authStore';
import { userProfileService } from '../services/userProfile.service';
import { getCurrentUser } from '../services/auth.service';
import { readPurpose, type StoredPurpose } from '../store/userPurpose';
import { changedProfilePatch } from '../services/profileWrite';

type InputState = 'default' | 'error' | 'success' | 'checking';
type PurposeType = StoredPurpose;

interface UseNicknameReturn {
  nickname: string;
  setNickname: (value: string) => void;
  inputState: InputState;
  errorMessage: string;
  isLoading: boolean;
  saveNickname: () => Promise<void>;
  skipNickname: () => Promise<void>;
  isNextEnabled: boolean;
  storedPurpose: PurposeType | null;
}

export function useNickname(): UseNicknameReturn {
  const [nickname, setNickname] = useState('');
  const [inputState, setInputState] = useState<InputState>('default');
  const [errorMessage, setErrorMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [storedPurpose, setStoredPurpose] = useState<PurposeType | null>(null);
  const { user } = useAuthStore();

  useEffect(() => {
    let cancelled = false;
    readPurpose()
      .then((value) => {
        if (!cancelled) setStoredPurpose(value);
      })
      .catch(() => {
        if (!cancelled) setStoredPurpose(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.$id]);

  // Prefill nickname if it was already set previously.
  useEffect(() => {
    let cancelled = false;

    const hydrateExistingNickname = async () => {
      try {
        const currentUser = await getCurrentUser();
        if (!currentUser) return;

        const userProfile = await userProfileService.getUserProfileByAuthId(currentUser.$id);
        const saved = userProfile?.nickname?.trim();

        if (cancelled) return;

        if (saved) {
          setNickname(saved);
          setInputState('success');
          setErrorMessage('');
        }
      } catch (e) {
        // If hydration fails we fall back to empty nickname;
        // user can still set it manually.
        if (!cancelled) setNickname('');
      }
    };

    hydrateExistingNickname();
    return () => {
      cancelled = true;
    };
  }, [user?.$id]);

  useEffect(() => {
    if (nickname.trim()) {
      setInputState('success');
      setErrorMessage('');
    } else {
      setInputState('default');
      setErrorMessage('');
    }
  }, [nickname]);

  const saveNickname = useCallback(async () => {
    if (!nickname.trim() || inputState !== 'success') {
      return;
    }

    setIsLoading(true);
    try {
      const currentUser = await getCurrentUser();
      if (!currentUser) {
        throw new Error('No authenticated user found');
      }

      const userProfile = await userProfileService.getUserProfileByAuthId(currentUser.$id);
      
      if (!userProfile || !userProfile.$id) {
        throw new Error('User profile not found');
      }

      const purpose = await readPurpose();
      const userType = purpose === 'seek-help' ? 'patient' : 'coach';
      const patch = changedProfilePatch(userProfile, {
        nickname: nickname.trim(),
        type: userType,
      });
      if (patch) {
        await userProfileService.updateUserProfile(userProfile.$id, patch);
      }

      setIsLoading(false);
    } catch (error: any) {
      console.error('Error saving nickname:', error);
      setErrorMessage(error.message || 'Failed to save nickname. Please try again.');
      setInputState('error');
      setIsLoading(false);
      throw error;
    }
  }, [nickname, inputState]);

  const skipNickname = useCallback(async () => {
    try {
      const currentUser = await getCurrentUser();
      if (!currentUser) {
        return;
      }

      const userProfile = await userProfileService.getUserProfileByAuthId(currentUser.$id);
      
      if (userProfile && userProfile.$id) {
        const purpose = await readPurpose();
        const userType = purpose === 'seek-help' ? 'patient' : 'coach';
        const patch = changedProfilePatch(userProfile, { type: userType });
        if (patch) {
          await userProfileService.updateUserProfile(userProfile.$id, patch);
        }
      }
    } catch (error) {
      console.error('Error updating user type on skip:', error);
    }
  }, []);

  const isNextEnabled = nickname.trim() && inputState === 'success' && !isLoading;

  return {
    nickname,
    setNickname,
    inputState,
    errorMessage,
    isLoading,
    saveNickname,
    skipNickname,
    isNextEnabled: isNextEnabled as boolean,
    storedPurpose,
  };
}