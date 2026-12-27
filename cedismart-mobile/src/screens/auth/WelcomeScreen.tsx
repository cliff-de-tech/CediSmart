import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WelcomeTour } from '../../components/shared/WelcomeTour';
import { initialWelcomePage, ONBOARDING_KEY, WELCOME_PAGE } from '../../utils/onboarding';
import { useThemeStore } from '../../stores/themeStore';

export default function WelcomeScreen({ navigation }: any) {
  const [page,setPage]=useState<number|null>(null);
  const dark=useThemeStore(state=>state.theme)==='dark';
  useEffect(()=>{
    let mounted=true;
    const restore=async()=>{
      // Explicit profile switch/login must take precedence over the tour.
      try {
        const redirect=await AsyncStorage.getItem('redirect_to_login');
        if (!mounted) return;
        if (redirect==='true') {
          await AsyncStorage.removeItem('redirect_to_login');
          if (mounted) navigation.replace('Login');
          return;
        }
        const visited=await AsyncStorage.getItem(ONBOARDING_KEY);
        if (mounted) setPage(initialWelcomePage(visited));
      } catch { if (mounted) setPage(WELCOME_PAGE); }
    };
    void restore();
    return ()=>{ mounted=false; };
  },[navigation]);
  const changePage=(next:number)=>{
    setPage(next);
    if (next===WELCOME_PAGE) void AsyncStorage.setItem(ONBOARDING_KEY,'true').catch(()=>{});
  };
  if (page===null) return <View style={{flex:1,backgroundColor:dark?'#07140f':'#f7faf6',alignItems:'center',justifyContent:'center'}}><ActivityIndicator color="#116a3b"/></View>;
  return <WelcomeTour page={page} onPage={changePage} onRegister={()=>navigation.navigate('Register')} onLogin={()=>navigation.navigate('Login')}/>;
}
