import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import {
  Canvas,
  Image as SkiaImage,
  useImage,
} from '@shopify/react-native-skia';
import ChevronLeftIcon from '../../assets/icons/chevron-left';
import CheckIcon from '../../assets/icons/check';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supportService } from '../../services/support.service';
import { useUserProfile } from '../../hooks/useUserProfile';
import { ScreenNames } from '../../constants/ScreenNames';
import {
  HELP_SUPPORT_MAX_CHARACTERS,
  HELP_SUPPORT_REASONS,
  sendHelpSupportMessage,
} from './helpSupportSubmit';

type HelpSupportRouteParams = {
  [ScreenNames.HELP_SUPPORT]: {
    preSelectedReason?: string;
  } | undefined;
};

interface CheckboxProps {
  label: string;
  checked: boolean;
  onToggle: () => void;
}

const Checkbox: React.FC<CheckboxProps> = ({ label, checked, onToggle }) => {
  return (
    <TouchableOpacity
      style={styles.checkboxContainer}
      onPress={onToggle}
      activeOpacity={0.7}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked && <CheckIcon width={15} height={11} color="#FFFFFF" />}
      </View>
      <Text style={[styles.checkboxLabel, !checked && styles.checkboxLabelUnselected]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
};

export const HelpSupport: React.FC = () => {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<HelpSupportRouteParams, typeof ScreenNames.HELP_SUPPORT>>();
  const { profile } = useUserProfile();
  const preSelectedReason = route.params?.preSelectedReason;
  const [selectedReason, setSelectedReason] = useState<string>(preSelectedReason || 'Technical Issue/Bug');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const maxCharacters = HELP_SUPPORT_MAX_CHARACTERS;

  const width = Dimensions.get('window').width;
  const bg = useImage(require('../../assets/gradient.png'));

  const selectReason = (reason: string) => {
    setSelectedReason(reason);
  };

  const handleSend = async () => {
    if (!selectedReason) {
      Alert.alert('Error', 'Please select a reason.');
      return;
    }

    if (message.trim().length === 0) {
      Alert.alert('Error', 'Please provide a description of your issue.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await sendHelpSupportMessage({
        selectedReason,
        message,
        userProfileId: profile?.$id,
        createSupportTicket: (params) => supportService.createSupportTicket(params),
      });

      if (result.alert.goBack) {
        Alert.alert(result.alert.title, result.alert.message, [
          {
            text: 'OK',
            onPress: () => navigation.goBack(),
          },
        ]);
      } else {
        Alert.alert(result.alert.title, result.alert.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    navigation.goBack();
  };

  return (
    <View style={styles.container}>
      <View style={styles.backgroundContainer}>
        <Canvas style={styles.backgroundCanvas}>
          <SkiaImage image={bg} x={0} y={0} width={width} height={300} fit="cover" />
        </Canvas>
      </View>

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardAvoidingView}
        >
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.backButton}
              activeOpacity={0.7}
            >
              <ChevronLeftIcon width={24} height={24} color="#ffffff" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Nevermore</Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          >
            {/* Title */}
            <Text style={styles.pageTitle}>How Can We Help You?</Text>

            {/* Select reason section */}
            <Text style={styles.sectionLabel}>Select reason(s):</Text>

            <View style={styles.checkboxList}>
              {HELP_SUPPORT_REASONS.map((reason) => (
                <Checkbox
                  key={reason}
                  label={reason}
                  checked={selectedReason === reason}
                  onToggle={() => selectReason(reason)}
                />
              ))}
            </View>

            {/* Description */}
            <Text style={styles.description}>
              Please tell us about the issue you are having and we will respond within 3-5 business days.
            </Text>

            {/* Text Input */}
            <View style={styles.inputContainer}>
              <TextInput
                style={styles.textInput}
                placeholder="Please give us as much detail about the problem you are experiencing."
                placeholderTextColor="rgba(255, 255, 255, 0.4)"
                multiline
                maxLength={maxCharacters}
                value={message}
                onChangeText={(text) => setMessage(text.slice(0, maxCharacters))}
                textAlignVertical="top"
                scrollEnabled
              />
              <Text style={styles.characterCount}>
                {message.length}/{maxCharacters}
              </Text>
            </View>

            {/* Send Button */}
            <TouchableOpacity
              style={[styles.sendButton, isSubmitting && styles.sendButtonDisabled]}
              onPress={handleSend}
              activeOpacity={0.8}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.sendButtonText}>Send</Text>
              )}
            </TouchableOpacity>

            {/* Cancel Button */}
            <TouchableOpacity
              style={styles.cancelButton}
              onPress={handleCancel}
              activeOpacity={0.7}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  backgroundContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 300,
    zIndex: 0,
  },
  backgroundCanvas: {
    height: 300,
  },
  safeArea: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  backButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 18,
    color: '#ffffff',
    fontFamily: 'Cinzel_600SemiBold',
    letterSpacing: 2,
  },
  headerSpacer: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 80,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '400',
    color: '#ffffff',
    marginBottom: 32,
    fontFamily: 'Cinzel_400Regular',
    letterSpacing: 0.5,
  },
  sectionLabel: {
    fontSize: 16,
    color: '#ffffff',
    marginBottom: 16,
    fontFamily: 'Roboto_400Regular',
  },
  checkboxList: {
    marginBottom: 24,
  },
  checkboxContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    backgroundColor: 'transparent',
    marginRight: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#8B5CF6',
    borderColor: '#8B5CF6',
  },
  checkboxLabel: {
    fontSize: 16,
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
  },
  checkboxLabelUnselected: {
    color: 'rgba(255, 255, 255, 0.5)',
  },
  description: {
    fontSize: 14,
    color: '#ffffff',
    marginBottom: 24,
    fontFamily: 'Roboto_400Regular',
    lineHeight: 20,
  },
  inputContainer: {
    position: 'relative',
    marginBottom: 24,
  },
  textInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 40,
    fontSize: 16,
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
    minHeight: 160,
  },
  characterCount: {
    position: 'absolute',
    bottom: 12,
    right: 16,
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.5)',
    fontFamily: 'Roboto_400Regular',
  },
  sendButton: {
    backgroundColor: '#8B5CF6',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  sendButtonDisabled: {
    opacity: 0.6,
  },
  sendButtonText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#ffffff',
    fontFamily: 'Roboto_600SemiBold',
  },
  cancelButton: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  cancelButtonText: {
    fontSize: 16,
    color: '#8B5CF6',
    fontFamily: 'Roboto_500Medium',
  },
});

export default HelpSupport;

