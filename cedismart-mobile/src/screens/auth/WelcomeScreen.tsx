import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WelcomeTour } from '../../components/shared/WelcomeTour';
import { WELCOME_PAGE } from '../../utils/onboarding';
import { useThemeStore } from '../../stores/themeStore';

export default function WelcomeScreen({ navigation }: any) {
  const [ready,setReady]=useState(false);
  const dark=useThemeStore(state=>state.theme)==='dark';
  useEffect(()=>{
    let mounted=true;
    const restore=async()=>{
      try {
        const redirect=await AsyncStorage.getItem('redirect_to_login');
        if (!mounted) return;
        if (redirect==='true') {
          await AsyncStorage.removeItem('redirect_to_login');
          if (mounted) navigation.replace('Login');
          return;
        }
      } catch {}
      if (mounted) setReady(true);
    };
    void restore();
    return ()=>{ mounted=false; };
  },[navigation]);
  if (!ready) return <View style={{flex:1,backgroundColor:dark?'#07140f':'#f7faf6',alignItems:'center',justifyContent:'center'}}><ActivityIndicator color="#116a3b"/></View>;
  return <WelcomeTour page={WELCOME_PAGE} onPage={()=>{}} onRegister={()=>navigation.navigate('Register')} onLogin={()=>navigation.navigate('Login')}/>;
}
