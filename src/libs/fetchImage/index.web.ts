import fetchAuthImage from '@libs/fetchAuthImage';

export default async function fetchImage(source: string, authToken: string) {
    const response = await fetchAuthImage(source, authToken);
    if (!response.ok) {
        throw new Error(`Failed to download receipt image (HTTP ${response.status})`);
    }

    const blob = await response.blob();
    return URL.createObjectURL(blob);
}
