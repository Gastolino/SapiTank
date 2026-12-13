# The App Store listing

`fastlane metadata` uploads what is in `metadata/`. Two files are not kept in git and must be written before review:

- `metadata/review_information/demo_password.txt`: the server's `REVIEW_CODE`.
- `metadata/review_information/first_name.txt`, `last_name.txt`, `phone_number.txt`, `email_address.txt`: the person App Review contacts.

Screenshots are uploaded in App Store Connect (6.9-inch iPhone at least). The age rating, the price of the subscription and the App Privacy answers are set there too; see docs/IOS.md.
