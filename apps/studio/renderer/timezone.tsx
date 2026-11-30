import React, {createContext,useContext} from 'react';
import type {Timezone} from '../../../packages/contracts';
export const TimezoneContext=createContext<Timezone>('Asia/Shanghai');
export const useTimezone=()=>useContext(TimezoneContext);
