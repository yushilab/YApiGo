package demo;

import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/users")
public class UserController {

    /** 按编号查询用户
     * @param id 用户编号
     */
    @GetMapping("/{id}")
    public Reply<User> detail(@PathVariable Long id) {
        return new Reply<>(new User(id, "Alex"));
    }

    /** 创建用户 */
    @PostMapping("/create")
    public Reply<User> create(@RequestBody NewUser input) {
        return new Reply<>(new User(1L, input.name()));
    }

    record Reply<T>(T data) {}
    record User(Long id, String name) {}
    record NewUser(@NotBlank String name) {}
}
