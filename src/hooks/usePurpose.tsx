import { useState, useCallback, useEffect } from 'react';
import { useAuthStore } from '../store/authStore';
import {
  clearPurposeValue,
  readPurpose,
  savePurposeValue,
  type StoredPurpose,
} from '../store/userPurpose';

type PurposeType = StoredPurpose;
type UserType = 'patient' | 'coach';

interface UsePurposeReturn {
  selectedPurpose: PurposeType | null;
  setSelectedPurpose: (purpose: PurposeType | null) => void;
  savePurpose: (purpose: PurposeType) => Promise<void>;
  getUserType: () => Promise<UserType>;
  clearPurpose: () => Promise<void>;
}

export function usePurpose(): UsePurposeReturn {
  const userId = useAuthStore((state) => state.user?.$id);
  const [selectedPurpose, setSelectedPurpose] = useState<PurposeType | null>(null);

  useEffect(() => {
    let cancelled = false;
    readPurpose()
      .then((purpose) => {
        if (!cancelled) setSelectedPurpose(purpose);
      })
      .catch(() => {
        if (!cancelled) setSelectedPurpose(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const savePurpose = useCallback(async (purpose: PurposeType) => {
    try {
      await savePurposeValue(purpose);
      setSelectedPurpose(purpose);
    } catch (error) {
      console.error('Error saving purpose:', error);
      throw error;
    }
  }, []);

  const getUserType = useCallback(async (): Promise<UserType> => {
    try {
      const purpose = await readPurpose();
      if (purpose === 'seek-help') {
        return 'patient';
      } else if (purpose === 'help-someone') {
        return 'coach';
      }
      return 'patient';
    } catch (error) {
      console.error('Error getting user type:', error);
      return 'patient';
    }
  }, []);

  const clearPurpose = useCallback(async () => {
    try {
      await clearPurposeValue();
      setSelectedPurpose(null);
    } catch (error) {
      console.error('Error clearing purpose:', error);
    }
  }, []);

  return {
    selectedPurpose,
    setSelectedPurpose,
    savePurpose,
    getUserType,
    clearPurpose,
  };
}
