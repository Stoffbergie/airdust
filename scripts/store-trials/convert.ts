const { shortenStoredMessages } = await import(`${process.env.REPO}/apps/daemon/src/store/shorterMessages.ts`); await shortenStoredMessages(process.argv[2]); console.log("converter ended");
