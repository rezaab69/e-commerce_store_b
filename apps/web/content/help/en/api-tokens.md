# API tokens

Let your own programs work with your store.

An API token lets a program do things in your store that you would do in the admin: keep stock the same as in your warehouse, fetch new orders, add products. Your plan has to include API access.

## Create a token

1. Open **Settings → API tokens** and choose **Create token**.
2. Name it after the program that will use it.
3. Choose its permissions. Give only what the program needs, and choose when it ends.
4. Copy the secret. You see it this once; keep it like a password.

A token opens this store only. It can never manage staff, payments, domains, your plan or other tokens, whatever you choose.

## Replace a secret

**Rotate** gives the token a new secret. The old one goes on working for as long as you choose, so that you can change the program without a pause. If somebody else may have seen the secret, choose **It stops now**.

## Stop a program

**Revoke** ends the token at once. A token goes on working when the person who created it leaves the store, so check the list when somebody leaves.

## See what it did

**Usage** shows what the token called in the last 30 days, and warns you when the program uses something that will stop working. The changes it made are in **Settings → Audit log**, under the name of the token.
