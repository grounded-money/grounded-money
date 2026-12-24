export const config = {
  cognitoUserPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID as string,
  cognitoClientId: import.meta.env.VITE_COGNITO_CLIENT_ID as string,
  awsRegion: (import.meta.env.VITE_AWS_REGION as string) || 'us-east-2',
  apiUrl: (import.meta.env.VITE_API_URL as string) || '',
};
