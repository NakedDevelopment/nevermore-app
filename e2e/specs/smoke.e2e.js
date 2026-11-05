// Smoke test: Welcome -> Sign In screen.
// Assumes the dev-client build is already installed on the target
// emulator/simulator and the app is freshly launched (see README.e2e.md).
describe('Welcome screen', () => {
  it('navigates to Sign In and shows the sign-in form', async () => {
    const signInLink = await $('~welcome-sign-in-link');
    await signInLink.waitForDisplayed({ timeout: 20000 });
    await signInLink.click();

    const emailInput = await $('~signin-email-input');
    await emailInput.waitForDisplayed({ timeout: 10000 });

    const passwordInput = await $('~signin-password-input');
    await expect(passwordInput).toBeDisplayed();

    const submitButton = await $('~signin-submit-button');
    await expect(submitButton).toBeDisplayed();
  });
});
