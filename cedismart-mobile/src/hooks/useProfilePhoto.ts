import { useCallback } from 'react';
import { Alert, AppState, Platform, type AlertButton } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { useAuthStore } from '../stores/authStore';
import { MAX_PHOTO_LENGTH, refreshProfile, saveProfilePhoto } from '../services/profilePhoto';

export function useProfilePhoto(view: () => void) {
  const id = useAuthStore(state => state.user?.id);
  const uri = useAuthStore(state => state.user?.avatar_url);
  const refresh = useCallback(() => {
    if (id) return refreshProfile(id).catch(() => {}); // Keep the last photo offline.
  }, [id]);

  useFocusEffect(useCallback(() => {
    void refresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => listener.remove();
  }, [refresh]));

  async function change(remove: boolean) {
    if (!id) return;
    try {
      let value = '';
      if (!remove) {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.6, base64: true,
        });
        if (result.canceled) return;
        const photo = result.assets[0]?.base64;
        if (!photo || photo.length + 23 > MAX_PHOTO_LENGTH) {
          Alert.alert('Choose a smaller photo', 'Crop the photo or select a smaller image.');
          return;
        }
        value = 'data:image/jpeg;base64,' + photo;
      }
      if (await saveProfilePhoto(id, value)) {
        Alert.alert(remove ? 'Photo removed' : 'Photo saved', 'Your profile will update on your other devices.');
      }
    } catch (err: any) {
      if (useAuthStore.getState().user?.id !== id) return;
      Alert.alert('Could not save photo', err?.response?.status === 422
        ? 'Choose a smaller JPEG, PNG or WebP image.'
        : 'Check your connection and try again.');
    }
  }

  function open() {
    const buttons: AlertButton[] = [
      { text: 'View Photo', onPress: view },
      { text: 'Change Photo', onPress: () => void change(false) },
      { text: 'Remove Photo', style: 'destructive', onPress: () => void change(true) },
    ];
    // Android supports at most three buttons. Back or a tap outside cancels.
    if (Platform.OS !== 'android') buttons.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Profile Photo', 'Changes sync to your CediSmart account on all devices.', buttons, { cancelable: true });
  }

  return { uri, open, refresh };
}
