import {Str} from 'expensify-common';
import DeviceInfo from 'react-native-device-info';

import type GenerateDeviceID from './types';

let cachedUniqueID: string | undefined;

const generateDeviceID: GenerateDeviceID = () => {
    if (!cachedUniqueID) {
        const deviceID = DeviceInfo.getDeviceId();
        cachedUniqueID = Str.guid(deviceID);
    }
    return Promise.resolve(cachedUniqueID);
};

export default generateDeviceID;
