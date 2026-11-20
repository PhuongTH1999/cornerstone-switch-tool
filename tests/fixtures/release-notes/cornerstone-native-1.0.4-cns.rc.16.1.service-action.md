## Các team cần làm gì

- [ ] Cập nhật `package.json` lên đúng `1.0.4-cns.rc.16.1`
- [ ] Chạy `yarn install`
- [ ] Kiểm tra các widget dùng chung `refId` trên cùng màn hình
- [ ] Test trên app 5.18.x: floating icon hiện đúng
- [ ] Test trên một app ngoài 5.18.x: không có thay đổi

```json
"@momo-platform/cornerstone-native": "1.0.4-cns.rc.16.1"
```

## Lưu ý

- **Dist-tag:** version này chưa gắn `latest`, phải ghi đúng version, không dùng `^`.
- **Log debug tạm:** log `[CNS-FL]` sẽ bị gỡ ở version sau.
- **Commit:** [a1b2c3d](https://git.example.com/cornerstone-native/-/commit/a1b2c3d)
